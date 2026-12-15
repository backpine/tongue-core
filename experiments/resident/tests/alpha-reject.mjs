// Never silently flatten an unsupported or incomplete transparent source.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
process.chdir(import.meta.dir + "/..");
mkdirSync(".lab", { recursive: true });
const root = mkdtempSync(process.cwd() + "/.lab/alpha-reject-");
for (const [name, codec, pix, error] of [
  ["missing", "libvpx-vp9", "yuv420p", /missing or invalid WebM alpha block/],
  ["vp8", "libvpx", "yuva420p", /requires VP9 WebM, got vp8/],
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
    "color=white@0.5:s=320x192:r=30,format=" + pix,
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
export default <Film width={320} height={192} fps={30}><Track id="picture"><Clip video={v} in={0} out={0.4}/></Track></Film>;`,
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
    { encoding: "utf8" },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, error);
  assert(!existsSync(output));
  console.log(name, "correctly refused");
}
