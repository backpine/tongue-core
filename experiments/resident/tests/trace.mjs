// LIBVA_TRACE writes one trace per thread. Check the lifetime of every
// format probe and require one successful export per input + output frame.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import features from "../features/cases.json" with { type: "json" };
import transparency from "../alpha/cases.json" with { type: "json" };
const alpha = process.env.TONGUE_SUITE === "alpha";
const cases = alpha ? transparency : features;
import studios from "../benchmarks/studios.json" with { type: "json" };
const dir = process.argv[2];
const report = {};
const read = (name) => readFileSync(dir + "/" + name, "utf8");
assert.match(read("control.log"), /Forbidden frame transfer: gl(MapBufferRange|ReadPixels)/);
const extended = process.argv[3] === "features";
for (const studio of extended ? cases : studios) {
  const key = studio.key;
  const result = extended ? JSON.parse(read(key + "-resident-0.json")).render : JSON.parse(read(key + ".json"));
  assert(result.ok);
  const surface = result.profile.surfaces;
  if (!extended) assert.equal(surface.imports, studio.frames * studio.sources);
  assert.equal(surface.outputs, studio.frames);
  const vp9 = [];
  let probes = 0,
    exports = 0,
    pictures = 0;
  for (const file of readdirSync(dir).filter((f) => f.startsWith(key + ".trace."))) {
    const lines = read(file).split("\n");
    // Count pictures separately for each VP9 hardware context, independently
    // of the application counters. Color and mask must each decode the film.
    if (alpha && extended) {
      for (const line of lines) {
        const id = line.match(/\[ctx (0x[0-9a-f]+)\].*VAProfileVP9Profile0.*VAEntrypointVLD/)?.[1];
        if (id)
          vp9.push(lines.filter((l) => l.includes("[ctx " + id + "]") && l.includes("va_TraceBeginPicture")).length);
      }
    }
    const events = lines.filter((line) => line.includes(" ret = "));
    for (const [i, event] of events.entries()) {
      if (event.includes("vaDeriveImage ret")) {
        assert.match(events[i + 1], /vaDestroyImage ret = VA_STATUS_SUCCESS/, "image probe not immediately destroyed");
        probes++;
      }
      assert.doesNotMatch(event, /va(GetImage|PutImage|CreateImage) ret/);
      if (event.includes("vaExportSurfaceHandle ret = VA_STATUS_SUCCESS")) exports++;
      if (event.includes("vaBeginPicture ret = VA_STATUS_SUCCESS")) pictures++;
    }
  }
  assert.equal(exports, surface.imports + (surface.alphaImports ?? 0) + surface.outputs);
  // VFR holds re-import a surface without decoding another picture.
  assert(pictures >= surface.outputs + surface.decoded + (surface.alphaDecoded ?? 0));
  if (alpha && extended) {
    const alphaFrames = studio.alphaFrames ?? studio.frames;
    assert.equal(surface.alphaImports, alphaFrames);
    assert.equal(surface.alphaDecoded, alphaFrames);
    assert(probes >= 3);
    assert.deepEqual(vp9, [alphaFrames, alphaFrames]);
  }
  report[key] = {
    ...surface,
    ...(vp9.length ? { vp9 } : {}),
    probes,
    exports,
    pictures,
    sha256: createHash("sha256")
      .update(readFileSync(dir + "/" + key + (extended ? "-resident.mp4" : ".mp4")))
      .digest("hex"),
  };
}
writeFileSync(dir + "/audit.json", JSON.stringify(report, null, 2) + "\n");
