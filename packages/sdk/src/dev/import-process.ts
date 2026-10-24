import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { openFilm } from "../project.ts";

// Imports a film's assets in a fresh process (the dev server runs this after every edit, because a
// running process keeps the first version of the film module).
//   bun import-process.ts <film>

await Effect.runPromise(openFilm(process.argv[2] ?? "").pipe(Effect.provide(BunServices.layer)));
