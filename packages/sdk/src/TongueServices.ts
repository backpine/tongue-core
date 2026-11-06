import { BunServices } from "@effect/platform-bun";
import type { Layer } from "effect";

// What the SDK runs on: the file system, paths and child processes, from Bun. Provide this layer
// once, where an application runs its Effects, instead of depending on @effect/platform-bun
// yourself (and keeping its version in step with the SDK's):
//
//   import { TongueServices, openFilm, renderVideo } from "@tongue-core/sdk"
//   await Effect.runPromise(program.pipe(Effect.provide(TongueServices.layer)))

/** The services every SDK function needs. */
export type TongueServices = BunServices.BunServices;

export const layer: Layer.Layer<TongueServices> = BunServices.layer;
