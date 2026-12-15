// LIBVA_TRACE writes one trace per thread. Check the lifetime of every
// format probe and require one successful export per input + output frame.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import studios from "../benchmarks/studios.json" with { type: "json" };
const dir = process.argv[2];
const report = {};
const read = (name) => readFileSync(dir + "/" + name, "utf8");
assert.match(read("control.log"), /Forbidden frame transfer: gl(MapBufferRange|ReadPixels)/);
for (const studio of studios) {
  const key = studio.key;
  const result = JSON.parse(read(key + ".json"));
  assert(result.ok);
  const surface = result.profile.surfaces;
  assert.equal(surface.imports, studio.frames * studio.sources);
  assert.equal(surface.outputs, studio.frames);
  let probes = 0,
    exports = 0,
    pictures = 0;
  for (const file of readdirSync(dir).filter((f) => f.startsWith(key + ".trace."))) {
    const events = read(file)
      .split("\n")
      .filter((line) => line.includes(" ret = "));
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
  assert.equal(exports, surface.imports + surface.outputs);
  assert(pictures >= exports);
  report[key] = {
    ...surface,
    probes,
    exports,
    pictures,
    sha256: createHash("sha256")
      .update(readFileSync(dir + "/" + key + ".mp4"))
      .digest("hex"),
  };
}
writeFileSync(dir + "/audit.json", JSON.stringify(report, null, 2) + "\n");
