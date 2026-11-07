// What a render drew, frame by frame, to compare one version of the renderer with another. A golden
// render is lossless (x264 at CRF 0, so every decoded frame is exactly the YUV the raster made), then
// hashed: an MD5 per frame and one for the decoded soundtrack. Two goldens of the same film agree
// frame for frame, or say which frames changed, by section; for frames that changed on purpose,
// PSNR says by how much.

/** The output of an ffmpeg run that writes text to stdout. */
function ffmpegText(args: ReadonlyArray<string>): string {
  const run = Bun.spawnSync(["ffmpeg", "-hide_banner", "-v", "error", ...args], { stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error(`ffmpeg ${args.join(" ")}: ${new TextDecoder().decode(run.stderr).trim().slice(-400)}`);
  return new TextDecoder().decode(run.stdout);
}

/** The MD5 of every video frame, in order. */
export function frameHashes(mp4: string): ReadonlyArray<string> {
  return ffmpegText(["-i", mp4, "-map", "0:v", "-f", "framemd5", "-"])
    .split("\n")
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.split(",").at(-1)?.trim() ?? "");
}

/** The MD5 of the soundtrack, decoded. */
export function audioHash(mp4: string): string {
  return /MD5=([0-9a-f]+)/.exec(ffmpegText(["-i", mp4, "-map", "0:a", "-c:a", "pcm_s16le", "-f", "md5", "-"]))?.[1] ?? "";
}

/** PSNR (dB) of each frame of `b` against `a`; Infinity where they are identical. */
export function framePsnr(a: string, b: string, skip = 0): ReadonlyArray<number> {
  // Frames are paired by index, not timestamp (encoders write different timebases), and `b` from
  // its frame `skip` on: a render of part of a film against a golden of all of it.
  const graph = `[0:v]settb=1,setpts=N[a];[1:v]trim=start_frame=${skip},settb=1,setpts=N[b];[a][b]psnr=stats_file=-:shortest=1`;
  const run = Bun.spawnSync(["ffmpeg", "-hide_banner", "-v", "error", "-i", a, "-i", b, "-lavfi", graph, "-f", "null", "-"], { stdout: "pipe", stderr: "pipe" });
  return new TextDecoder().decode(run.stdout)
    .split("\n")
    .flatMap((line) => {
      const m = /psnr_avg:(\S+)/.exec(line);
      if (!m) return [];
      return [m[1] === "inf" ? Number.POSITIVE_INFINITY : Number(m[1])];
    });
}

/** A section of the film: a clip of its main track, by id. */
export interface Section {
  readonly id: string;
  readonly from: number;
  readonly to: number;
}

export interface Golden {
  readonly film: string;
  readonly range: readonly [number, number];
  readonly frames: ReadonlyArray<string>;
  readonly audio: string;
  /** The media's hashes when it was made (media.ts): a golden only compares against the same media. */
  readonly media: Readonly<Record<string, string>>;
  /** The commit it was made at, and whether the tree had changes. */
  readonly commit: string;
}

/** Frames whose hashes differ, by section. */
export function changedBySection(a: Golden, b: Golden, sections: ReadonlyArray<Section>): ReadonlyArray<{ readonly section: string; readonly frames: number; readonly changed: ReadonlyArray<number> }> {
  const [from] = a.range;
  return sections.map((s) => {
    const changed: Array<number> = [];
    for (let f = Math.max(s.from, from); f < s.to; f++) if (a.frames[f - from] !== b.frames[f - from]) changed.push(f);
    return { section: s.id, frames: s.to - s.from, changed };
  });
}

export function parseGolden(text: string): Golden {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== "object" || raw === null) throw new Error("golden: not an object");
  const get = (key: string): unknown => (key in raw ? Object.getOwnPropertyDescriptor(raw, key)?.value : undefined);
  const film = get("film"), range = get("range"), frames = get("frames"), audio = get("audio"), media = get("media"), commit = get("commit");
  if (typeof film !== "string" || typeof audio !== "string" || typeof commit !== "string") throw new Error("golden: film, audio and commit must be strings");
  if (!Array.isArray(range) || typeof range[0] !== "number" || typeof range[1] !== "number") throw new Error("golden: range must be [from, to]");
  if (!Array.isArray(frames) || !frames.every((f) => typeof f === "string")) throw new Error("golden: frames must be strings");
  const mediaOut: Record<string, string> = {};
  if (typeof media === "object" && media !== null) for (const [k, v] of Object.entries(media)) if (typeof v === "string") mediaOut[k] = v;
  return { film, range: [range[0], range[1]], frames: frames.filter((f) => typeof f === "string"), audio, media: mediaOut, commit };
}
