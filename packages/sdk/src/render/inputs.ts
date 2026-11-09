import { Effect, FileSystem, Option } from "effect";
import { AssetFailure } from "../errors.ts";
import { videoInputs, type OpenFilm } from "../project.ts";
import { isRemoteSource } from "@tongue-core/project/media";
import { acquireMedia } from "../media/cache.ts";

// Before anything is drawn: every video the film declares has a file to decode its frames from.
// A render reads each video's original file (the build only holds its facts, a poster and a
// preview-quality proxy), so a missing one is an error now, not a frozen poster in the output.

/** The film's videos and where each is decoded from; fails naming every one whose file isn't there. */
export const checkVideoInputs = Effect.fn("checkVideoInputs")(function* (film: OpenFilm) {
  const fs = yield* FileSystem.FileSystem;
  const resolved = { ...videoInputs(film) };
  yield* Effect.forEach(film.assets.filter((asset) => asset.kind === "video" && isRemoteSource(asset.source)), (asset) => Effect.gen(function* () {
    if (film.sources && Object.hasOwn(film.sources, asset.name)) return;
    const original = film.originals?.find((item) => item.kind === asset.kind && item.name === asset.name);
    const acquired = yield* acquireMedia(`video:${asset.name}`, asset.source, original?.hash ?? asset.sha256, film.media);
    resolved[asset.name] = acquired.file;
  }), { concurrency: film.media?.concurrency ?? 4 });
  const inputs = Object.entries(resolved);
  const missing: Array<{ readonly name: string; readonly path: string }> = [];
  for (const [name, path] of inputs) {
    const info = yield* fs.stat(path).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "File") missing.push({ name, path });
  }
  if (missing.length === 0) return inputs;
  const listed = missing.map((m) => `"${m.name}" at ${m.path}`).join(", ");
  const example = missing.map((m) => `"${m.name}": "/path/to/${m.name}.mp4"`).join(", ");
  const flags = missing.map((m) => `--source ${m.name}=/path/to/${m.name}.mp4`).join(" ");
  return yield* new AssetFailure({
    asset: missing.map((m) => `video:${m.name}`).join(", "),
    message: `A render decodes each video from its original file, and ${missing.length === 1 ? `video ${listed} isn't there` : `these aren't there: ${listed}`}. Put ${missing.length === 1 ? "it" : "them"} there, or say where ${missing.length === 1 ? "it is" : "they are"}: openFilm's sources option ({ ${example} }), or ${flags} with the tongue command.`,
  });
});
