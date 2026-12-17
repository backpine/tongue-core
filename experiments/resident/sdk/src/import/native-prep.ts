import { join } from "node:path";
import { readFileSync, rmSync } from "node:fs";
import { Effect } from "effect";
import { PROXY_SEGMENT_SECONDS, type RgbaImage, type VideoAlpha } from "@tongue-core/engine";
import { runTool, runToolBytes } from "../tools.ts";
import { AssetFailure, messageOf } from "../errors.ts";
import { writeMp4 } from "../render/mp4.ts";
import { fitEven } from "./convert.ts";

const prepare = join(import.meta.dir, "../../../.deps/prepare");
export const useNativePrep = process.env["TONGUE_NATIVE_PREP"] === "1";
const fail = (file: string, message: string) => new AssetFailure({ asset: file, message });
export const nativePoster = Effect.fn("nativePoster")(function* (
  file: string,
  seconds: number,
  width: number,
  height: number,
  alpha?: VideoAlpha,
) {
  const data = yield* runToolBytes(prepare, [
    "poster",
    file,
    String(width),
    String(height),
    alpha ? "1" : "0",
    String(Math.round(seconds * 30)),
  ]);
  if (data.length !== width * height * 4) return yield* fail(file, "Incomplete GPU poster");
  return { width, height, data } satisfies RgbaImage;
});
export const nativeProxy = Effect.fn("nativeProxy")(function* (
  file: string,
  video: { width: number; height: number; fps: number; alpha?: VideoAlpha },
  dir: string,
) {
  if (video.fps !== 30 || (video.alpha && video.alpha !== "vp9"))
    return yield* fail(file, "Expected 30 fps AVC, HEVC or VP9 alpha for the native proxy");
  const fit = fitEven(video.width, video.height, 1280);
  const width = Math.floor(fit.width / 16) * 16;
  const height = 2 * Math.round((fit.height * width) / fit.width / 2);
  const spool = join(dir, ".native-video");
  const make = Effect.gen(function* () {
    const { stdout } = yield* runTool(prepare, [
      "proxy",
      file,
      String(width),
      String(height),
      video.alpha ? "1" : "0",
      spool,
    ]);
    yield* Effect.try({
      try: () => {
        const data = readFileSync(spool);
        const limit = PROXY_SEGMENT_SECONDS * video.fps;
        let pos = 0,
          frame = 0,
          chunk = 0;
        while (pos < data.length) {
          const start = pos;
          let count = 0;
          while (count < limit && pos < data.length) {
            const length = data.readUInt32BE(pos);
            if (!length || pos + 5 + length > data.length || data[pos + 4] !== Number(count % 15 === 0))
              throw new Error("Invalid AVC packet or keyframe interval");
            pos += 5 + length;
            count++;
          }
          writeMp4(
            [data.subarray(start, pos)],
            null,
            join(dir, String(chunk++).padStart(5, "0") + ".mp4"),
            width,
            video.alpha ? 2 * height : height,
            video.fps,
            count,
            false,
          );
          frame += count;
        }
        if (!frame || frame !== Number(stdout.trim())) throw new Error("Incorrect proxy duration");
      },
      catch: (e) => fail(file, messageOf(e)),
    });
  });
  yield* make.pipe(Effect.ensuring(Effect.sync(() => rmSync(spool, { force: true }))));
});
