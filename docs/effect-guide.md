# Effect in tongue-core

How the Effect layers (`packages/sdk`, `packages/cli`, `packages/project`) are written. Every snippet below was
typechecked (strict, `noUncheckedIndexedAccess`) and run against the pinned versions, and passed
the no-casts AST check. The scratch project they came from:
`/tmp/claude-1000/-home-backpine-remote-projects/b2cbeb1b-985b-4a37-92d1-6e5f4018db90/scratchpad/effect-guide`.

## Versions

```bash
bun add effect@4.0.6 @effect/platform-bun@4.0.6     # exact pins, both packages always the same version
bun add -d typescript@5.9.3 @types/bun@1.3.1
```

- **4.0.6** (2026-10-22): the latest 4.0 patch. It carries two fixes we depend on: child-process
  cleanup now waits for the whole process group (ffmpeg, render workers), and CLI flag parsing
  fixes. The user's `tongue/audio-studio` runs 4.0.5 with the same APIs.
- Module map: `effect` (Effect, Layer, Context, Schema, Stream, Queue, Deferred, Config,
  ConfigProvider, FileSystem, Path, Predicate), `effect/cli`, `effect/process`, `effect/testing`,
  `@effect/platform-bun` (BunRuntime, BunServices).
- Upstream guidance lives in the source: `LLMS.md` and `ai-docs/src/**` of Effect-TS/effect at
  tag `effect@4.0.6`. Read the matching example before using an API you haven't used here.

## House rules

1. **Effect is for orchestration only.** `sdk`, `cli` and `project` use Effect (`templates`
   only to read template.json); `film`, `engine` and `player` are plain TypeScript with no Effect
   dependency. Nothing per frame goes through Effect.
2. **Services** are `class X extends Context.Service<X, XOperations>()("tongue/<package>/X")`, with
   the interface named `XOperations`, for what the coordinating process uses itself. Backends that
   run inside the render workers (rasters, encoders) are **not** services: the workers are separate
   processes running plain TypeScript, so the coordinator picks a backend by name
   (`raster/backends.ts`, `encode/encoders.ts`) and each worker builds its own. A Layer can't cross
   a process boundary. (Today the SDK needs no services of its own: it uses the platform's,
   `FileSystem`, `Path` and `ChildProcessSpawner`, provided by `TongueServices.layer`.)

   **Extension points** follow the same line. What runs in the coordinator is an option on the
   call, holding values the consumer built: a sound processor (`AudioProcessor`) is made with
   `AudioProcessor.make`, which takes the services it needs from where it is made (`Effect.context`)
   and provides them to itself, so its `process` needs nothing and `renderVideo`'s requirements
   never grow. The SDK checks what comes back (rate, channels, length: sync is enforced, not
   trusted). What would run inside the workers is chosen by name or by module path, never passed
   as a closure. Selections that must reach another process (which clips a stem takes) are data;
   only the resolved clip ids cross.
3. **Functions that return Effects** use `Effect.fn("Service.method")(function*…)`. Use
   `Effect.fnUntraced` for internal helpers. Never `.pipe` an `Effect.fn`: pass combinators as
   extra arguments, e.g. `Effect.fn("x")(function*(){…}, Effect.scoped)`.
4. **Errors** are `Schema.TaggedError` classes with a `message` an agent can act on. They live in
   one `errors.ts` per package, plus a `Schema.Union` of the public ones and an exhaustive
   `switch` that maps each to an exit code.
5. **Unknown input is decoded once, at the edge,** with Schema (JSON timelines, files, flags).
   Build decoders at module level. Inside Effect code use `Predicate.*`, not hand-rolled
   `isRecord`. (`film` and `engine` keep their own guards: they don't depend on Effect.)
6. **Anything that must be cleaned up is acquired in a Scope:** child processes, temp
   directories, native handles.
7. **The raw-frame pipe into ffmpeg uses `Bun.spawn`,** wrapped as a scoped resource.
   `effect/process` is for everything else (see "The frame pipe into ffmpeg").
8. **No casts:** no `as` (not `as const` either), no `<T>x`, no `!`, no `any`. See Cast traps.

## Services and swappable backends

> The pattern below is how to write a service. The SDK's rasters and encoders ended up as named
> registries instead (house rule 2): they are chosen in the coordinator but run in worker processes.

```ts
import { Config, Context, Effect, Layer, Schema } from "effect"

export class RasterFailure extends Schema.TaggedError<RasterFailure>()("RasterFailure", {
  backend: Schema.String,
  message: Schema.String
}) {}

export interface RasterOperations {
  readonly name: string
  readonly draw: (list: Uint8Array, out: Uint8Array) => Effect.Effect<void, RasterFailure>
}
export class Raster extends Context.Service<Raster, RasterOperations>()("tongue/sdk/Raster") {}

export const wasmRasterLayer = Layer.succeed(Raster, Raster.of({
  name: "wasm",
  draw: (_list, out) => Effect.sync(() => out.fill(0))
}))

// Construction that can fail puts its error in the Layer's error channel.
export const nativeRasterLayer = (libraryPath: string) =>
  Layer.effect(Raster, Effect.gen(function*() {
    const library = yield* loadNativeLibrary(libraryPath)          // Effect<…, RasterFailure>
    return Raster.of({
      name: `native (${library.path})`,
      draw: Effect.fnUntraced(function*(_list: Uint8Array, out: Uint8Array) { out.fill(1) })
    })
  }))

// Choose at the edge from config. Literals infer the union: no `as const`.
const RasterChoice = Config.schema(Schema.Literals(["auto", "wasm", "native"]), "TONGUE_RASTER").pipe(
  Config.withDefault("auto")
)
export const rasterLayer = Layer.unwrap(Effect.gen(function*() {
  const choice = yield* RasterChoice
  if (choice === "wasm") return wasmRasterLayer
  const native = nativeRasterLayer("/opt/tongue/libtongue_raster.so")
  return choice === "native" ? native : native.pipe(Layer.catch(() => wasmRasterLayer)) // auto: fall back
}))

// Consumers only see the service.
export const drawFrame = Effect.fn("drawFrame")(function*(list: Uint8Array) {
  const raster = yield* Raster
  const out = new Uint8Array(16)
  yield* raster.draw(list, out)
  return { backend: raster.name }
})
```

- Compose with `Layer.provide` (hides the dependency) and `Layer.provideMerge` (also exposes it).
  `Layer.mergeAll` puts independent layers side by side.
- An invalid `TONGUE_RASTER=bogus` fails with a typed `ConfigError` ("Expected "auto" | "wasm" | "native"").
- Environments are Layers too: a `BunServerLayer` (ffmpeg, native raster, filesystem) and a
  `CloudflareLayer` (Dynamic Workers) that provide the same SDK services.

## Errors and exit codes

```ts
export class InvalidTimeline extends Schema.TaggedError<InvalidTimeline>()("InvalidTimeline", { message: Schema.String }) {}
export class InvalidProps extends Schema.TaggedError<InvalidProps>()("InvalidProps", {
  clip: Schema.String, issues: Schema.Array(Schema.String), message: Schema.String
}) {}
export class EncoderFailure extends Schema.TaggedError<EncoderFailure>()("EncoderFailure", {
  encoder: Schema.String, exitCode: Schema.Int, message: Schema.String
}) {}

export const SdkError = Schema.Union([InvalidTimeline, InvalidProps, EncoderFailure])
export type SdkError = typeof SdkError.Type

// Exhaustive: a new error without a case is a compile error.
export const exitCodeOf = (error: SdkError): number => {
  switch (error._tag) {
    case "InvalidTimeline":
    case "InvalidProps": return 2   // the input is wrong; the caller can fix it
    case "EncoderFailure": return 3  // the machine is wrong: ffmpeg, drivers, devices
  }
}
```

- Raise with `return yield* new InvalidTimeline({ message })`. The `return` tells TypeScript the
  branch ends.
- Recover with `Effect.catchTag("EncoderFailure", …)` / `Effect.catchTags({…})`, or translate
  with `Effect.mapError`. For a failure carrying a tagged `reason`, see `Effect.catchReason`.
- Exit codes: 0 ok, 2 bad input, 3 machine/environment, 64 CLI usage (see CLI).

## Schema at the boundary, and film's `t`

```ts
const SceneClip = Schema.TaggedStruct("scene", {
  scene: Schema.String,
  props: Schema.Record(Schema.String, Schema.Unknown),
  from: Schema.optional(Schema.Int)
})
const VideoClip = Schema.TaggedStruct("video", {
  video: Schema.String, in: Schema.optional(Schema.Finite), out: Schema.optional(Schema.Finite), speed: Schema.optional(Schema.Finite)
})
export const Timeline = Schema.Struct({
  fps: Schema.Int,
  tracks: Schema.Array(Schema.Struct({ id: Schema.String, clips: Schema.Array(Schema.Union([SceneClip, VideoClip])) }))
})

const decodeTimelineJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Timeline)) // built once
export const parseTimeline = Effect.fn("parseTimeline")((text: string) =>
  decodeTimelineJson(text).pipe(Effect.mapError((error) => new InvalidTimeline({ message: error.message })))
)
```

`film` has its own small schema `t` with no dependencies. **The SDK does not re-express `t` in
Effect Schema.** It runs `t`'s own parser and lifts the result into the error channel, so there is
one validator and one set of messages:

```ts
// film's shape (simplified): parse(unknown) → { ok: true, value } | { ok: false, issues }
export const decodeProps = <A>(clip: string, schema: T<A>, input: unknown): Effect.Effect<A, InvalidProps> => {
  const result = schema.parse(input)
  if (result.ok) return Effect.succeed(result.value)
  const issues = result.issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message))
  return Effect.fail(new InvalidProps({ clip, issues, message: `${clip}: ${issues.join("; ")}` }))
}

// When a `t` value must sit inside an Effect Schema (a field of a timeline), wrap it with a guard:
export const fromT = <A>(schema: T<A>) => Schema.declare((u: unknown): u is A => schema.parse(u).ok)
```

## Concurrency: a segment queue, workers, interruption

A render is a queue of segments drained by N worker processes. Each worker runs in its own scope,
so success, failure or interruption all kill its process. `Effect.forEach` fails fast and
interrupts the siblings: one failing worker stops the render and leaves no processes behind
(verified with `pgrep`).

```ts
import { Cause, Deferred, Effect, Queue, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

const runWorker = Effect.fn("runWorker")(function*(index: number, segments: Queue.Dequeue<Segment, Cause.Done>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const mine = yield* Queue.unbounded<Segment, Cause.Done>()
  const handle = yield* spawner.spawn(ChildProcess.make(process.execPath, [workerEntry], {
    // stdin is a Stream: this worker's segments as JSON lines
    stdin: Stream.fromQueue(mine).pipe(Stream.map((s) => `${JSON.stringify(s)}\n`), Stream.encodeText),
    forceKillAfter: "2 seconds"
  })).pipe(Effect.mapError((e) => new WorkerFailure({ worker: index, message: e.message })))

  const ready = yield* Deferred.make<void>()
  const next = Effect.gen(function*() {
    const segment = yield* Queue.take(segments).pipe(Effect.option)
    if (segment._tag === "None") return yield* Queue.end(mine) // queue drained: close the worker's stdin
    yield* Queue.offer(mine, segment.value)
  })
  // stdout as lines: "ready" once, then "done <id>" per segment, each pulling the next one
  yield* handle.stdout.pipe(
    Stream.decodeText(), Stream.splitLines,
    Stream.runForEach((line) => (line === "ready" ? Deferred.succeed(ready, undefined) : Effect.void).pipe(Effect.andThen(next))),
    Effect.mapError((e) => new WorkerFailure({ worker: index, message: e.message }))
  )
  const code = yield* handle.exitCode.pipe(Effect.mapError((e) => new WorkerFailure({ worker: index, message: e.message })))
  if (code !== ChildProcessSpawner.ExitCode(0)) return yield* new WorkerFailure({ worker: index, message: `exited with ${code}` })
}, Effect.scoped) // the scope owns the child process

export const renderAll = (workers: number, all: ReadonlyArray<Segment>) => Effect.gen(function*() {
  const segments = yield* Queue.unbounded<Segment, Cause.Done>()
  yield* Queue.offerAll(segments, all)
  yield* Queue.end(segments)
  return yield* Effect.forEach(Array.from({ length: workers }, (_, i) => i), (i) => runWorker(i, segments), { concurrency: "unbounded" })
})
```

- A queue that can be closed has `Cause.Done` in its error type. `Queue.end` closes it, and
  `Stream.fromQueue` ends cleanly at `Done`.
- Use `Effect.forEach(…, { concurrency: n })` for bounded parallelism, and
  `Effect.forkScoped` / `Effect.forkChild` + `Fiber.join` for background work. Use `Deferred`
  for one-shot signals ("worker ready").
- For whole output (`ffprobe`, `git`), `spawner.string(cmd)` and `spawner.lines(cmd)` collect it in
  one call.

## The frame pipe into ffmpeg

Measured on the build laptop (300 1080p I420 frames, 933 MB, into `cat > /dev/null`):

| path | throughput | parent CPU | buffer reuse safe? |
|---|---|---|---|
| `effect/process`, stdin = `Stream.fromQueue`, fresh copy per frame | 2.8–3.4 GB/s | 320–405 ms | yes (each frame is a new buffer) |
| `effect/process`, same, reusing buffers | 8.7–11 GB/s | 93–137 ms | **no**: 98 of 200 frames corrupted even with a pool of 4 |
| `Bun.spawn`, `await write` + `await flush()` per frame, one reused buffer | 9.1–11.5 GB/s | 89–115 ms | **yes**: 0 of 200 corrupted |

`Stream.fromQueue` pulls frames in batches and the Node-style stdin keeps references, so a reused
buffer gets overwritten before it's written. The rendering hot path (worker → encoder) therefore
uses `Bun.spawn` as a scoped resource:

```ts
const spawnEncoder = (cmd: ReadonlyArray<string>) =>
  Effect.acquireRelease(
    Effect.sync(() => Bun.spawn([...cmd], { stdin: "pipe", stdout: "ignore", stderr: "pipe" })),
    (proc) => Effect.sync(() => { if (proc.exitCode === null) proc.kill() })
  )

export const encodeFrames = (cmd: ReadonlyArray<string>, frames: number, draw: (i: number, into: Uint8Array) => void) =>
  Effect.gen(function*() {
    const proc = yield* spawnEncoder(cmd)
    const frame = new Uint8Array(1920 * 1080 * 1.5)
    // write() returns a Promise when Bun's buffer is full, and that Promise rejects with EPIPE if
    // ffmpeg has died: await write and flush together, in one guarded call.
    const send = Effect.promise(async () => {
      try {
        await proc.stdin.write(frame)
        await proc.stdin.flush()     // backpressure; once it resolves the buffer may be reused
        return true
      } catch {
        return false
      }
    })
    const failure = Effect.promise(async () => {
      const exitCode = await proc.exited
      const stderr = await new Response(proc.stderr).text()
      return new EncoderFailure({ encoder: cmd[0] ?? "ffmpeg", exitCode, message: stderr.trim().slice(-800) || `exited with ${exitCode}` })
    })
    for (let i = 0; i < frames; i++) {
      draw(i, frame)                 // plain TS: engine + raster
      if (!(yield* send)) return yield* Effect.flatMap(failure, Effect.fail)
    }
    yield* Effect.promise(async () => proc.stdin.end())
    if ((yield* Effect.promise(() => proc.exited)) !== 0) return yield* Effect.flatMap(failure, Effect.fail)
  }).pipe(Effect.scoped)
```

- Run ffmpeg with `-v error`. stderr is only read after exit, and a chatty encoder would fill the pipe
  and stall. For verbose children, drain stderr in a forked fiber (`Effect.forkScoped`) while writing.
- A dead encoder becomes `EncoderFailure` with its exit code and the tail of its stderr
  ("Unknown encoder libx999"), not an uncaught EPIPE (verified).

Everything that isn't a high-throughput byte pipe goes through `effect/process`: `ffprobe`, the
concat/mux step, and render-worker control channels.

## Files and paths

```ts
import { Effect, FileSystem, Path } from "effect"

export const withWorkDirectory = Effect.fn("withWorkDirectory")(function*(segments: number) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "tongue-render-" })   // deleted with the scope
  const list = path.join(dir, "segments.txt")
  yield* fs.writeFileString(list, Array.from({ length: segments }, (_, i) => `file 'seg-${i}.mp4'`).join("\n") + "\n")
  return (yield* fs.readFileString(list)).trim().split("\n").length
}, Effect.scoped)
```

`BunServices.layer` provides FileSystem, Path, ChildProcessSpawner, Crypto, Stdio and Terminal. Bun's
child-process spawner is the Node implementation (`@effect/platform-node-shared`).

## The CLI

```ts
import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Config, Console, Effect, Layer, Option, Schema } from "effect"
import { Argument, CliError, CliOutput, Command, Flag } from "effect/cli"

const tongue = Command.make("tongue").pipe(
  Command.withSharedFlags({
    json: Flag.Boolean("json").pipe(Flag.withDescription("Print machine-readable JSON (for agents)"), Flag.withDefault(false))
  }),
  Command.withDescription("Render and inspect tongue films")
)

const report = Effect.fn("report")(function*(value: object, human: string) {
  const root = yield* tongue                                     // a subcommand reads its parent's flags
  yield* Console.log(root.json ? JSON.stringify({ ok: true, ...value }) : human)
})

const render = Command.make("render", {
  film: Argument.String("film").pipe(Argument.withDescription("The film module (film.tsx)")),
  scale: Flag.Finite("scale").pipe(
    Flag.withSchema(Schema.Finite.pipe(Schema.check(Schema.isBetween({ minimum: 0.05, maximum: 4 })))), Flag.withDefault(1)),
  raster: Flag.Literals("raster", ["auto", "native", "wasm", "gpu"]).pipe(
    Flag.withFallbackConfig(Config.schema(Schema.Literals(["auto", "native", "wasm", "gpu"]), "TONGUE_RASTER")), // flag > env > default
    Flag.withDefault("auto")),
  from: Flag.Int("from").pipe(Flag.optional)                    // Option<number>
}, Effect.fn(function*({ film, scale, raster, from }) {
  const result = yield* sdk.render(film, { scale, raster, from: Option.getOrElse(from, () => 0) })
  yield* report(result, `wrote ${result.out}`)
})).pipe(Command.withDescription("Render a film to video"))

export const command = tongue.pipe(Command.withSubcommands([render, info]))

// A parse error happens before --json is parsed, so read argv for it.
const wantsJson = process.argv.includes("--json")
const quietHelp = CliOutput.layer({ ...CliOutput.defaultFormatter(), formatHelpDoc: () => "" })
const fail = (tag: string, message: string, code: number) =>
  Console.error(JSON.stringify({ ok: false, error: { tag, message } })).pipe(
    Effect.andThen(Effect.sync(() => { process.exitCode = code })))

const main = command.pipe(
  Command.run({ version: "0.1.0", renderErrors: !wantsJson }),
  Effect.catch((error) => {
    if (Schema.is(SdkError)(error)) return fail(error._tag, error.message, exitCodeOf(error))
    if (CliError.isCliError(error)) {
      const problems = error._tag === "ShowHelp" ? error.errors : [error]
      if (problems.length === 0) return Effect.void                        // plain --help
      return wantsJson ? fail("UsageError", problems.map((p) => p.message).join("; "), 64)
                       : Effect.sync(() => { process.exitCode = 64 })     // Command.run already printed it
    }
    return Effect.fail(error)
  }),
  Effect.provide(wantsJson ? Layer.merge(BunServices.layer, quietHelp) : BunServices.layer)
)
BunRuntime.runMain(main)
```

What agents get (verified):

```
$ tongue --json render film.tsx          → stdout {"ok":true,"out":"out/film.mp4",…}                          exit 0
$ tongue --json render film.mov          → stderr {"ok":false,"error":{"tag":"InvalidFilm","message":…}}       exit 2
$ tongue --json render x --raster bogus  → stderr {"ok":false,"error":{"tag":"UsageError","message":"Invalid value for flag --raster: …"}}  exit 64
$ TONGUE_RASTER=gpu tongue --json render film.tsx → "raster":"gpu"
```

- Constructors: `Flag.String | Boolean | Int | Finite | Literals | Path | File | Directory | Redacted`;
  `Argument.String | Int | Finite | Path | File | …` (plus `Argument.variadic`). Validate with
  `withSchema`. `Flag.optional` yields `Option`.
- Without `--json`, `Command.run` prints help plus an `ERROR` block and the process exits 64.

## Testing with bun:test

No vitest: run Effects with `Effect.runPromise` and give each test its own Layers.

```ts
import { expect, test } from "bun:test"
import { BunServices } from "@effect/platform-bun"
import { ConfigProvider, Effect, Fiber, Layer } from "effect"
import { Command } from "effect/cli"
import { TestClock, TestConsole } from "effect/testing"

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.scoped(effect))
const config = (env: Record<string, string>) => ConfigProvider.layer(ConfigProvider.fromUnknown(env))

test("TONGUE_RASTER picks the backend", async () => {
  const layer = rasterLayer.pipe(Layer.provide(config({ TONGUE_RASTER: "wasm" })))
  expect((await run(drawFrame(new Uint8Array(1)).pipe(Effect.provide(layer)))).backend).toBe("wasm")
})

test("a typed failure is a value", async () => {
  expect((await run(Effect.flip(parseTimeline(`{"fps":"thirty"}`))))._tag).toBe("InvalidTimeline")
})

test("TestClock moves time without waiting", async () => {
  const result = await run(Effect.gen(function*() {
    const fiber = yield* Effect.forkChild(Effect.sleep("10 minutes").pipe(Effect.as("woke")))
    yield* TestClock.adjust("10 minutes")
    return yield* Fiber.join(fiber)
  }).pipe(Effect.provide(TestClock.layer())))
  expect(result).toBe("woke")
})

test("the CLI runs with explicit args; TestConsole captures output", async () => {
  const lines = await run(Effect.gen(function*() {
    yield* Command.runWith(command, { version: "test" })(["--json", "info", "film.tsx"])
    return yield* TestConsole.logLines
  }).pipe(Effect.provide(Layer.merge(BunServices.layer, TestConsole.layer))))
  expect(JSON.parse(String(lines[0]))).toMatchObject({ ok: true })
})
```

`Effect.exit(…)` gives an `Exit` for asserting `_tag === "Failure"`; `Effect.flip` turns the
failure into the success value.

## Gotchas

**API changes since the user's `tongue` repo** (pinned to `4.0.0-beta.102`; other projects pin
rc.112–rc.117):

| beta / rc | 4.0 |
|---|---|
| `Schema.TaggedErrorClass<Self>()("Tag", {…})` | `Schema.TaggedError<Self>()("Tag", {…})` (also `Schema.Error<Self>("Tag")({…})`) |
| `effect/unstable/cli`, `…/process`, `…/reactivity`, `…/http`, `…/httpapi`, `…/rpc` | `effect/cli`, `effect/process`, `effect/reactivity`, `effect/http`, `effect/http-api`, `effect/rpc` |
| `Flag.Float`, `Flag.Integer` (older docs) | `Flag.Finite`, `Flag.Int` |
| `Queue.Done` | `Cause.Done` |

Unchanged: `Context.Service` + `.of`, `Layer.effect/succeed/unwrap/provide/provideMerge`,
`Effect.fn`, `BunRuntime.runMain`, `BunServices.layer`, `ConfigProvider.fromUnknown` + `ConfigProvider.layer`.

**Cast traps**, and the cast-free way:
- Effect's own docs write `as const` (`Effect.as("done" as const)`, literal arrays). It isn't needed:
  `Schema.Literals([…])`, `Flag.Literals` and `Config.schema` infer literal unions through const
  type parameters. If a literal must stay narrow, annotate the variable.
- `JSON.parse` returns `any`: assign it to `unknown`, or decode with `Schema.fromJsonString(…)`.
- `catch` handlers receive a union: narrow with `Schema.is(UnionSchema)`, `CliError.isCliError`,
  `Predicate.*` or `instanceof`, never `as`.
- `TestConsole.logLines` is `ReadonlyArray<unknown>`: `String(line)` before `JSON.parse`.
- Platform values that can be absent (`proc.exitCode`, array access): check them; `!` is banned.
- Not a cast trap but a crash trap: Bun's `FileSink.write()` can return a Promise. Not awaiting it
  leaves an EPIPE rejection unhandled when the child dies, which kills the process with exit 1 even
  though Effect reported the typed failure. Always `await` it, inside `try` (snippet above).

**Performance:** Effect costs microseconds per operation, irrelevant per segment or per command
and wasteful per pixel. The engine and rasterizers stay plain TS and Rust, called from inside an
Effect. Measured overhead here: 12 segments over 4 Effect-managed worker processes in 195 ms,
for 150 ms of simulated work. The frame pipe numbers are above.

**CLI quirks:**
- Parse errors arrive as `CliError.ShowHelp` with `errors: [...]`, not as the individual errors.
- Help is printed even with `renderErrors: false`; swap the formatter (`CliOutput.layer`) to
  silence it.
- `Command.runWith(command, config)(args)` runs a command without touching `process.argv`.
