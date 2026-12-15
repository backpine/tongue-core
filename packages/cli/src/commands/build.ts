import { rendererFlags, withRenderer } from "../renderer.ts";
import { relative } from "node:path";
import { buildFilm } from "@tongue-core/sdk";
import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { report } from "../root.ts";

// `tongue build`: a film project into film.json, build.json and a bundle per scene.

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export const build = Command.make("build", { ...rendererFlags,
  project: Argument.String("project").pipe(Argument.withDescription("The film project folder (default: here)"), Argument.withDefault(".")),
  out: Flag.String("out").pipe(Flag.withDescription("Where to write the build (default: the project's dist/)"), Flag.optional),
}, Effect.fn("build")(function* ({ project, out }) {
  const built = yield* buildFilm(project, Option.match(out, { onNone: () => ({}), onSome: (o) => ({ out: o }) }));
  const { doc, manifest, files } = built.build;
  const clips = doc.tracks.reduce((n, t) => n + t.clips.length, 0);
  const sizes = files.map((f) => ({ path: f.path, bytes: new TextEncoder().encode(f.text).length }));
  yield* report({ dir: built.dir, manifest, files: sizes, film: { ...doc.film, tracks: doc.tracks.length, clips, scenes: doc.scenes.length } }, [
    `Built ${manifest.project} into ${relative(process.cwd(), built.dir) || "."}: ${doc.film.width}×${doc.film.height}, ${doc.film.length} frames (${(doc.film.length / doc.film.fps).toFixed(2)} s), ${plural(doc.tracks.length, "track")}, ${plural(clips, "clip")}`,
    ...sizes.map((f) => `  ${f.path.padEnd(36)} ${(f.bytes / 1024).toFixed(1).padStart(7)} KB`),
    ...doc.warnings.map((w) => `! ${w}`),
  ].join("\n"));
}, withRenderer)).pipe(
  Command.withDescription("Build a film project: film.json (the timeline as data), build.json and one bundle per scene."),
);
