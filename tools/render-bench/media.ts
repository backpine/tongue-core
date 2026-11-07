// The benchmark film's media, generated with ffmpeg rather than kept in the repository. Each file is
// shaped like what makes real films slow or tricky: a screen recording far larger than the frame
// (3024 × 1964) with fine detail and a keyframe only every 250 frames, a camera, a variable frame
// rate clip, photos in three formats (one with transparency), music, a whoosh, and a "voice" whose
// syllables land on the words of lib/transcript.json, so narration has real timing.
//
// Files are made once into <project>/assets/media/ and kept while their recipe is unchanged (RECIPE
// beside them, not a .json, which a project build would read as data). A frame hash baseline is
// only meaningful against the same media, so baselines record the media's hashes (see goldens.ts).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** One generated file: its path under assets/media/ and the ffmpeg arguments that make it. */
interface Recipe {
  readonly file: string;
  readonly args: ReadonlyArray<string>;
}

/** x264 for fixtures: a keyframe exactly every 250 frames (no scene cuts), BT.709 limited range,
 *  the tags real recordings carry. */
const H264_250 = [
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-g", "250", "-keyint_min", "250", "-sc_threshold", "0", "-bf", "2",
  "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
];

/** Commas inside an ffmpeg expression are escaped: unescaped they separate filters. */
const expr = (text: string): string => text.replaceAll(",", "\\,");

/** A voice: a vowel-like tone (a voiced fundamental with two formants) during each word. */
function voiceExpression(words: ReadonlyArray<{ readonly start: number; readonly end: number }>): string {
  const during = words.map((w) => `between(t,${w.start},${w.end})`).join("+");
  const vowel = "0.5*sin(2*PI*140*t)+0.3*sin(2*PI*700*t)*sin(2*PI*4*t)+0.2*sin(2*PI*1220*t)";
  return expr(`0.32*(${vowel})*min(1,${during})`);
}

function readWords(projectDir: string): ReadonlyArray<{ readonly start: number; readonly end: number }> {
  const raw: unknown = JSON.parse(readFileSync(join(projectDir, "lib/transcript.json"), "utf8"));
  const words = typeof raw === "object" && raw !== null && "words" in raw && Array.isArray(raw.words) ? raw.words : [];
  return words.flatMap((w: unknown) =>
    typeof w === "object" && w !== null && "start" in w && "end" in w && typeof w.start === "number" && typeof w.end === "number" ? [{ start: w.start, end: w.end }] : []);
}

function recipes(projectDir: string): ReadonlyArray<Recipe> {
  return [
    {
      // The screen: testsrc2's fine moving detail with a ruled grid, at the size of a Retina screen
      // recording and about its bitrate. 40 s, so a walkthrough of it seeks across keyframes.
      file: "screen.mp4",
      args: ["-f", "lavfi", "-i", "testsrc2=s=3024x1964:r=30:d=40", "-vf", "drawgrid=w=48:h=48:t=1:c=white@0.25", ...H264_250, "-crf", "26"],
    },
    {
      // The camera: a 1080p source with colour that turns over time.
      file: "camera.mp4",
      args: ["-f", "lavfi", "-i", "testsrc=s=1920x1080:r=30:d=40", "-vf", "hue=h=t*18:s=1.2", ...H264_250],
    },
    {
      // Timeline footage: 1280 × 720, 12 s.
      file: "clip.mp4",
      args: ["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=12", ...H264_250],
    },
    {
      // A variable frame rate clip: every fifth frame dropped, timestamps kept.
      file: "vfr.mp4",
      args: ["-f", "lavfi", "-i", "testsrc=s=960x540:r=30:d=6", "-vf", expr("select=not(eq(mod(n,5),4))"), "-fps_mode", "vfr", ...H264_250],
    },
    { file: "photo.jpg", args: ["-f", "lavfi", "-i", "gradients=s=2400x1600:c0=0x1f6fd0:c1=0xf0a040:c2=0x8a2be2:n=3:seed=7:d=1", "-frames:v", "1", "-q:v", "3"] },
    {
      file: "cutout.png",
      args: ["-f", "lavfi", "-i", "testsrc2=s=900x900:d=1", "-vf", `format=rgba,geq=${expr("r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*lt(hypot(X-450,Y-450),420)'")}`, "-frames:v", "1"],
    },
    { file: "texture.webp", args: ["-f", "lavfi", "-i", "cellauto=s=1200x800:rule=110:seed=3", "-frames:v", "1", "-c:v", "libwebp", "-quality", "90"] },
    {
      file: "music.wav",
      args: ["-f", "lavfi", "-i", `aevalsrc=${expr("0.12*(sin(2*PI*220*t)+sin(2*PI*277.2*t)+sin(2*PI*329.6*t))*(0.6+0.4*sin(2*PI*0.25*t))|0.12*(sin(2*PI*220.5*t)+sin(2*PI*277.6*t)+sin(2*PI*330.1*t))*(0.6+0.4*sin(2*PI*0.25*t))")}:s=48000:d=80`, "-c:a", "pcm_s16le"],
    },
    { file: "whoosh.wav", args: ["-f", "lavfi", "-i", `aevalsrc=${expr("0.5*(2*random(0)-1)*sin(PI*t/1.2)")}:s=48000:d=1.2`, "-af", "bandpass=f=900:w=800", "-c:a", "pcm_s16le"] },
    { file: "voice.wav", args: ["-f", "lavfi", "-i", `aevalsrc=${voiceExpression(readWords(projectDir))}:s=48000:d=6.2`, "-c:a", "pcm_s16le"] },
  ];
}

const fingerprint = (recipe: Recipe): string => createHash("sha256").update(JSON.stringify(recipe)).digest("hex").slice(0, 16);

/** Makes every file whose recipe changed or that is missing; returns the media folder. */
export function ensureMedia(projectDir: string, log: (line: string) => void = () => {}): string {
  const dir = join(projectDir, "assets/media");
  mkdirSync(dir, { recursive: true });
  const manifestPath = join(dir, "RECIPE");
  const made: Record<string, string> = existsSync(manifestPath) ? recordOf(JSON.parse(readFileSync(manifestPath, "utf8"))) : {};
  for (const recipe of recipes(projectDir)) {
    const out = join(dir, recipe.file);
    if (made[recipe.file] === fingerprint(recipe) && existsSync(out)) continue;
    const started = performance.now();
    const run = Bun.spawnSync(["ffmpeg", "-hide_banner", "-v", "error", "-y", ...recipe.args, out], { stdout: "ignore", stderr: "pipe" });
    if (run.exitCode !== 0) throw new Error(`ffmpeg couldn't make ${recipe.file}: ${new TextDecoder().decode(run.stderr).trim().slice(-600)}`);
    made[recipe.file] = fingerprint(recipe);
    log(`  made ${recipe.file} (${Math.round(performance.now() - started)} ms)`);
  }
  writeFileSync(manifestPath, `${JSON.stringify(made, null, 2)}\n`);
  return dir;
}

/** The media's content hashes, by file: what a baseline was made against. */
export function mediaHashes(projectDir: string): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const recipe of recipes(projectDir)) {
    out[recipe.file] = createHash("sha256").update(readFileSync(join(projectDir, "assets/media", recipe.file))).digest("hex").slice(0, 16);
  }
  return out;
}

function recordOf(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof value !== "object" || value === null) return out;
  for (const [k, v] of Object.entries(value)) if (typeof v === "string") out[k] = v;
  return out;
}
