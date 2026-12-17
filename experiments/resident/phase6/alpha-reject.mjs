// Never silently flatten an unsupported or incomplete transparent source.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
process.chdir(import.meta.dir + "/..");
mkdirSync(".lab", { recursive: true });
const root = mkdtempSync(process.cwd() + "/.lab/p6/reject-");
const rejected = [];
for (const [name, codec, pix, error] of [
  ["missing", "libvpx-vp9", "yuv420p", /WebM alpha metadata and mask disagree/],
  ["vp8", "libvpx", "yuva420p", /expected a single unencrypted VP9 video track/],
]) {
  const dir = join(root, name),
    film = join(dir, "film.tsx"),
    output = join(dir, "unexpected.mp4");
  mkdirSync(dir);
  execFileSync("ffmpeg", [
    "-nostdin",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=white@0.5:s=1920x1080:r=30,format=" + pix,
    "-frames:v",
    "12",
    "-c:v",
    codec,
    "-auto-alt-ref",
    "0",
    "-threads",
    "1",
    "-metadata:s:v:0",
    "alpha_mode=1",
    join(dir, "test.webm"),
  ]);
  writeFileSync(join(dir, "package.json"), '{"type":"module","private":true}');
  writeFileSync(
    film,
    `import { Film, Clip, Track, video } from "@tongue-core/film";
const v = video("test.webm", {name:"matte"});
export default <Film width={1920} height={1080} fps={30}><Track id="picture"><Clip video={v} in={0} out={0.4}/></Track></Film>;`,
  );
  const result = spawnSync(
    "bun",
    [
      "cli/src/bin.ts",
      "render",
      film,
      "--resident",
      "--encoder",
      "vaapi-h264",
      "--workers",
      "1",
      "--out",
      output,
      "--json",
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        TONGUE_DIRECT_VA: "1",
        TONGUE_NATIVE_INPUT: "1",
        TONGUE_NATIVE_AV: "1",
        TONGUE_DIRECT_DECODE: "1",
        TONGUE_FFPROBE: "/disabled/ffprobe",
      },
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, error);
  assert(!existsSync(output));
  rejected.push({fixture: name, reason: error.source, wroteOutput: existsSync(output)});
  console.log(name, "correctly refused");
}
writeFileSync("phase6/results/rejections.json", JSON.stringify(rejected, null, 2) + "\n");
