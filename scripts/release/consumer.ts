import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Schema } from "effect";
import { packageName } from "../../packages/renderer/src/backends/definitions.ts";
import type { Packed } from "./pack.ts";
import { must } from "./shell.ts";
import { newest, type Published } from "./registry.ts";
import { availableDevices } from "./devices.ts";
import { readJsonObject, ReleaseError, ROOT, runsOn, writeJson } from "./workspace.ts";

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
    appleH264: Schema.optional(Schema.Union([
      Schema.Struct({ quality: Schema.Literal("standard"), targetBps: Schema.Int.check(Schema.isGreaterThan(0)) }),
      Schema.Struct({ quality: Schema.Literal("maximum") }),
    ])),
    workers: Schema.Array(Schema.Struct({
      encoded: Schema.Int, hostFrames: Schema.Literal(0), retainedSurfaces: Schema.Literal(0),
    })),
  }) }),
})));

function checkApple(tongue: (...args: string[]) => string, expected: string, cwd: string) {
  const report = doctor(tongue("doctor"));
  if (report.backendPackage.version !== expected) throw new ReleaseError("Wrong Apple backend version");
  tongue("init", "promo", "--template", "promo");
  for (const mode of ["default", "standard", "maximum", "hevc"]) {
    const codec = mode === "hevc" ? "hevc" : "h264";
    const flags = mode === "hevc" ? ["--renderer", "apple", "--encoder", "videotoolbox-hevc"]
      : mode === "default" ? [] : ["--apple-h264-quality", mode];
    const file = mode + ".mp4";
    const result = movie(tongue("render", "promo", "--from", "0", "--to", "30", "--workers", "2", "--out", file, ...flags));
    const device = result.profile.device;
    const stream = must(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
      "stream=codec_name,nb_frames", "-of", "csv=p=0", file], { cwd });
    const quality = mode === "hevc" ? undefined : mode === "default" ? "maximum" : mode;
    if (device.appleH264?.quality !== quality || result.encoder !== "videotoolbox-" + codec || device.backendPackage.sha256 !== report.backendPackage.sha256 ||
        device.workers.length !== 2 || device.workers.some(w => w.encoded !== 15) || stream !== codec + ",30")
      throw new ReleaseError("Failed Apple export check for " + mode);
  }
}

// Install the release's tarballs in clean projects, with Bun and with npm, and use them. All other
// dependencies resolve from npm, including the CLI when a backend is released on its own. A
// tarball this machine can't install (a platform package for the other host) is checked by
// packing alone: its payload was tested on its own host (see native.ts).
export function checkInstall(all: readonly Packed[], published: Published) {
  const packages = all.filter(p => runsOn(p.staged.manifest));
  for (const p of all) if (!packages.includes(p)) console.log("  not installed here: " + p.name + " (another host's package)");
  if (!packages.length) return;
  const selected = new Map(packages.map(p => [p.name, p]));
  const cli = "@tongue-core/cli";
  const version = (name: string) => selected.get(name)?.staged.workspace.version ?? newest(published, name);
  const available = availableDevices();
  const devices = [...available].filter(id => selected.has(packageName(id)));
  const apple = devices.includes("apple");
  const cpu = selected.has("@tongue-core/renderer-cpu") || selected.has("@tongue-core/media-linux-x64");
  const mediaWin = selected.has("@tongue-core/media-win32-x64");
  const testCli = devices.length > 0 || cpu || mediaWin || selected.has(cli) || selected.has("@tongue-core/renderer");
  const cliVersion = version(cli);
  const appleVersion = version("@tongue-core/renderer-apple");
  if (testCli && !cliVersion) throw new ReleaseError("Missing CLI for consumer tests");
  for (const tool of ["bun", "npm"]) {
    const cwd = mkdtempSync(join(tmpdir(), "tongue-consumer-"));
    try {
      const env = { TONGUE_MEDIA_CACHE: join(cwd, "cache") };
      const options = { cwd, env };
      const manifest = { name: "tongue-consumer", private: true, type: "module" };
      const cliFromNpm = testCli && !selected.has(cli) && cliVersion;
      if (tool === "bun") {
        const overrides = Object.fromEntries(packages.map(p => [p.name, "file:" + p.tarball]));
        // Install only roots directly. In a CLI release this exercises the
        // optional host and device dependency chain exactly as a user gets it.
        const indirect = new Set(packages.flatMap(p => p.staged.workspace.internal));
        const dependencies = Object.fromEntries(Object.entries(overrides).filter(([name]) => !indirect.has(name)));
        if (cliFromNpm) dependencies[cli] = cliFromNpm;
        writeJson(join(cwd, "package.json"), { ...manifest, dependencies, overrides });
        must(["bun", "install", "--ignore-scripts"], options);
      } else {
        writeJson(join(cwd, "package.json"), manifest);
        must(["npm", "install", "--ignore-scripts", "--prefer-online", "--no-audit", "--no-fund",
          ...packages.map(p => p.tarball), ...(cliFromNpm ? [cli + "@" + cliFromNpm] : [])], options);
      }
      for (const p of packages) {
        const installed = readJsonObject(join(cwd, "node_modules", p.name, "package.json"));
        if (installed["version"] !== p.staged.workspace.version) throw new ReleaseError("Wrong version of " + p.name);
      }
      const bin = join(cwd, "node_modules/.bin/" + (process.platform === "win32" ? (tool === "npm" ? "tongue.cmd" : "tongue.exe") : "tongue"));
      const tongue = (...args: string[]) => must([bin, "--json", ...args], options);
      if (testCli && !must([bin, "--version"], options).includes(String(cliVersion)))
        throw new ReleaseError("Unexpected installed CLI version");
      if (testCli && appleVersion && process.platform === "darwin" && process.arch === "arm64") {
        checkApple(tongue, appleVersion, cwd);
        console.log("  " + tool + " default, Standard and Maximum H.264 and pinned HEVC passed");
      }
      const backendsToCheck: Array<"cpu" | "amd" | "nvidia"> = [];
      if (cpu) backendsToCheck.push("cpu");
      for (const id of devices) if (id !== "apple") backendsToCheck.push(id);
      for (const backend of backendsToCheck) {
        const info = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
          backendPackage: Schema.Struct({ name: Schema.String, version: Schema.String, source: Schema.Literal("package") }),
        })))(tongue("doctor", "--renderer", backend)).backendPackage;
        const name = packageName(backend);
        if (info.name !== name || info.version !== version(name)) throw new ReleaseError("Wrong installed " + name);
      }
      console.log("  " + tool + " clean install passed");
      if (tool === "npm") for (const gpu of devices) {
        console.log("  Verifying installed GPU output on " + gpu);
        const output = must(["bun", "tools/certify/output.ts", bin], {
          cwd: ROOT, env: { ...env, TONGUE_TEST_APPLE: apple ? "1" : "0", TONGUE_TEST_NVIDIA: gpu === "nvidia" ? "1" : "0" },
        });
        console.log("  " + output.split("\n").filter(line => line.startsWith("ok ")).length + " GPU output checks passed");
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
}
