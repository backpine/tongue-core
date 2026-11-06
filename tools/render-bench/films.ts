import { existsSync } from "node:fs";
import { join } from "node:path";
import { ensureMedia } from "./media.ts";

// The films the bench renders. `everything` lives in the repository (its media generated on first
// use); `walkthrough` is the real product walkthrough from the performance handoff, used when it is
// on this machine (TONGUE_WALKTHROUGH and TONGUE_WALKTHROUGH_MEDIA say where).

export interface BenchFilm {
  readonly name: string;
  /** What `openFilm` opens: a project, or a build folder. */
  readonly path: string;
  /** Where its videos are decoded from, when that isn't beside it. */
  readonly sources: Readonly<Record<string, string>>;
  /** Named ranges of frames, [from, to), for timing one kind of content on its own. */
  readonly ranges: Readonly<Record<string, readonly [number, number]>>;
}

const ROOT = join(import.meta.dir, "../..");
const EVERYTHING = join(import.meta.dir, "films/everything");

/** The benchmark film: six feature scenes (0–900), timeline footage and a still (900–1230), the
 *  walkthrough (1230–1830), morphs and narration (1830–2234). See films/everything/film.tsx. */
function everything(log: (line: string) => void): BenchFilm {
  ensureMedia(EVERYTHING, log);
  return {
    name: "everything",
    path: EVERYTHING,
    sources: {},
    ranges: { all: [0, 2234], scenes: [0, 900], footage: [900, 1230], walkthrough: [1230, 1830], tail: [1830, 2234] },
  };
}

function walkthrough(): BenchFilm | null {
  const path = process.env["TONGUE_WALKTHROUGH"] ?? "/tmp/tongue-phase1-walkthrough/dist";
  const media = process.env["TONGUE_WALKTHROUGH_MEDIA"] ?? "";
  if (!existsSync(join(path, "build.json")) || !media || !existsSync(join(media, "screen.mp4"))) return null;
  return {
    name: "walkthrough",
    path,
    sources: { screen: join(media, "screen.mp4"), camera: join(media, "camera.mp4") },
    ranges: { all: [0, 3826], zoomed: [1050, 1350], opening: [0, 300] },
  };
}

export function benchFilm(name: string, log: (line: string) => void): BenchFilm {
  if (name === "everything") return everything(log);
  if (name === "walkthrough") {
    const film = walkthrough();
    if (!film) throw new Error("The walkthrough isn't on this machine: set TONGUE_WALKTHROUGH (its dist/) and TONGUE_WALKTHROUGH_MEDIA (screen.mp4, camera.mp4).");
    return film;
  }
  throw new Error(`No bench film "${name}" (everything, walkthrough).`);
}

export const REPO = ROOT;
