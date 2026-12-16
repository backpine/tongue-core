import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Schema } from "effect";
import type { Packed } from "./pack.ts";
import { must } from "./shell.ts";
import { ReleaseError, writeJson } from "./workspace.ts";

const identity = Schema.Struct({
  name: Schema.Literal("@tongue-core/renderer-apple"), version: Schema.String, sha256: Schema.String,
});
const doctor = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  requested: Schema.Literal("auto"), provider: Schema.Literal("apple-macos-sdr"),
  backendPackage: Schema.Struct({ ...identity.fields, source: Schema.Literal("package") }),
})));
const movie = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  raster: Schema.Literal("gpu"), encoder: Schema.String, frames: Schema.Literal(30),
  profile: Schema.Struct({ device: Schema.Struct({
    provider: Schema.Literal("apple-macos-sdr"), backendPackage: identity,
    workers: Schema.Array(Schema.Struct({
      encoded: Schema.Int, hostFrames: Schema.Literal(0), retainedSurfaces: Schema.Literal(0),
    })),
  }) }),
})));

// Both installs get every other dependency from the registry. Bun starts
// with only the CLI. Overrides supply its two unpublished optional packages.
export function smokeApple(packages: readonly Packed[], log: (line: string) => void) {
  const apple = packages.find(p => p.name === "@tongue-core/renderer-apple");
  const cli = packages.find(p => p.name === "@tongue-core/cli");
  if (!apple || !cli) throw new ReleaseError("Incomplete Apple release");
  for (const tool of ["bun", "npm"]) {
    const cwd = mkdtempSync(join(tmpdir(), "tongue-apple-check-"));
    try {
      const options = { cwd, env: { TONGUE_MEDIA_CACHE: join(cwd, "cache") } };
      const manifest = { name: "apple-consumer", private: true, type: "module" };
      if (tool === "bun") {
        const overrides = Object.fromEntries(packages.map(p => [p.name, "file:" + p.tarball]));
        writeJson(join(cwd, "package.json"), { ...manifest, dependencies: { [cli.name]: "file:" + cli.tarball }, overrides });
        must(["bun", "install", "--ignore-scripts"], options);
      } else {
        writeJson(join(cwd, "package.json"), manifest);
        must(["npm", "install", "--ignore-scripts", "--prefer-online", "--no-audit", "--no-fund",
          ...packages.map(p => p.tarball)], options);
      }
      const tongue = (...args: string[]) => must([join(cwd, "node_modules/.bin/tongue"), "--json", ...args], options);
      const report = doctor(tongue("doctor"));
      if (report.backendPackage.version !== apple.staged.workspace.version)
        throw new ReleaseError("Wrong Apple backend version");
      tongue("init", "promo", "--template", "promo");
      for (const codec of ["h264", "hevc"]) {
        const flags = codec === "h264" ? [] : ["--renderer", "apple", "--encoder", "videotoolbox-hevc"];
        const file = codec + ".mp4";
        const result = movie(tongue("render", "promo", "--from", "0", "--to", "30", "--workers", "2", "--out", file, ...flags));
        const device = result.profile.device;
        const stream = must(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
          "stream=codec_name,nb_frames", "-of", "csv=p=0", file], options);
        if (result.encoder !== "videotoolbox-" + codec || device.backendPackage.sha256 !== report.backendPackage.sha256 ||
            device.workers.length !== 2 || device.workers.some(w => w.encoded !== 15) || stream !== codec + ",30")
          throw new ReleaseError("Failed Apple export check for " + codec);
      }
      log("  " + tool + " clean install passed automatic H.264 and pinned HEVC");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
}
