import { expect, test } from "bun:test";
import { Deferred, Effect, Fiber, FileSystem, Stream } from "effect";
import {
  createTongue, legacyRenderer, openFilm, rendererLayer, renderVideo, renderVideoEvents, TongueServices, type RendererProvider,
} from "../src/index.ts";

test("policy rejects an unavailable backend before opening even a missing project", async () => {
  let opens = 0;
  const provider: RendererProvider = { ...legacyRenderer, open: (...args) => {
    opens++;
    return legacyRenderer.open(...args);
  }};
  for (const policy of [{ native: true }, { gpuVideo: true }, { device: "missing" }]) {
    const client = createTongue({ renderer: { provider, policy } });
    await expect(client.render("missing", {})).rejects.toMatchObject({ _tag: "BackendUnavailable" });
  }
  expect(opens).toBe(0);
});

test("interrupting a provider releases the job and a new job can finish", async () => {
  const program = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ directory: import.meta.dir });
    const path = dir + "/film.tsx";
    yield* fs.writeFileString(path, 'import { Clip, Film, scene, Stage, Track } from "@tongue-core/film";\n' +
      'const s=scene({name:"one",duration:2,render:()=><Stage/>}); export default <Film width={160} height={90} fps={30}><Track id="v"><Clip id="a" scene={s} props={{}}/></Track></Film>');
    const started = yield* Deferred.make<void>();
    let active = 0;
    const provider: RendererProvider = {
      ...legacyRenderer, id: "fixture",
      render: () => Effect.acquireUseRelease(
        Effect.sync(() => active++),
        () => Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
        () => Effect.sync(() => { active--; }),
      ),
    };
    const job = Effect.gen(function* () {
      const film = yield* openFilm(path);
      return yield* renderVideo(film);
    }).pipe(Effect.provide(rendererLayer({ provider })));
    const fiber = yield* Effect.forkScoped(job);
    yield* Deferred.await(started);
    expect(active).toBe(1);
    yield* Fiber.interrupt(fiber);
    expect(active).toBe(0);
    const film = yield* openFilm(path);
    const out = dir + "/ok.mp4";
    const events = yield* renderVideoEvents(film, { out, workers: 1, encoder: "x264" }).pipe(Stream.runCollect);
    expect(events[0]?._tag).toBe("Started");
    expect(events.at(-1)?._tag).toBe("Done");
    expect(yield* fs.exists(out)).toBe(true);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(TongueServices.layer)));
}, 15000);
