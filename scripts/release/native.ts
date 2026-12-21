import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { must, run } from "./shell.ts";
import { checkGpuExports } from "./gpu.ts";
import { hostsOf, HOST, isJsonObject, readJsonObject, ReleaseError, ROOT, runsOn, text, type JsonObject, type Native } from "./workspace.ts";

// Native payloads. A platform package (one with a "native" field) ships binaries that only its own
// host can build: Apple's on a Mac, the Linux ones on Linux. The host that can build one builds
// it, runs its hardware tests, and commits the payload (target/bin, lib/) together with
// build.json, which records:
//
//   inputs  a digest of the source files the payload was built from ("native.inputs")
//   files   the sha256 of every payload file
//   built   where and when it was built
//   tested  the digest of the exact payload bytes that passed `bun run verify:hw`, where and when
//
// From that record and the working tree, either machine can tell whether a payload is ready to
// publish without building or testing it itself. Publishing never builds native code.

export const RECORD = "build.json";

export interface BuildRecord {
  readonly inputs: string;
  readonly files: Readonly<Record<string, string>>;
  readonly built: { readonly host: string; readonly at: string };
  readonly tested: { readonly files: string; readonly host: string; readonly at: string } | null;
}

/** A platform package as this module needs it. Workspace and graph Member both fit. */
export interface Platform {
  readonly name: string;
  readonly manifest: JsonObject;
  readonly native: Native | null;
  /** Its folder: absolute, or relative to the repo root. */
  readonly dir: string;
}

export type NativeState =
  /** Built from the current source, and those bytes passed their hardware tests. */
  | { readonly kind: "ready"; readonly record: BuildRecord }
  /** Built from the current source; those bytes haven't passed their hardware tests. */
  | { readonly kind: "untested"; readonly record: BuildRecord }
  /** The source changed since the committed build. */
  | { readonly kind: "stale"; readonly record: BuildRecord }
  /** The payload on disk isn't what build.json recorded (edited, rebuilt without recording, or partly missing). */
  | { readonly kind: "modified"; readonly record: BuildRecord; readonly files: ReadonlyArray<string> }
  /** No build.json yet. */
  | { readonly kind: "unbuilt" };

const sha256 = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");
const packageDir = (p: Platform): string => (isAbsolute(p.dir) ? p.dir : join(ROOT, p.dir));
const nativeConfig = (p: Platform): Native => {
  if (!p.native) throw new ReleaseError(`${p.name} isn't a platform package (no "native" field)`);
  return p.native;
};

/** The payload: every "files" entry but README.md and src/ (TypeScript, compiled when staged). */
export function payloadEntries(p: Platform): ReadonlyArray<string> {
  const files = p.manifest["files"];
  if (!Array.isArray(files)) throw new ReleaseError(`${p.name} has no "files" list`);
  return files.filter((f): f is string => typeof f === "string" && f !== "README.md" && f !== "src");
}

/** Every payload file on disk, relative to the package, sorted; and the entries that don't exist. */
export function payloadFiles(p: Platform): { readonly files: ReadonlyArray<string>; readonly missing: ReadonlyArray<string> } {
  const dir = packageDir(p);
  const files: Array<string> = [];
  const missing: Array<string> = [];
  const walk = (path: string) => {
    if (statSync(path).isDirectory()) for (const name of readdirSync(path)) walk(join(path, name));
    else files.push(relative(dir, path).replaceAll("\\", "/"));
  };
  for (const entry of payloadEntries(p)) {
    const path = join(dir, entry);
    if (existsSync(path)) walk(path);
    else missing.push(entry);
  }
  return { files: files.sort(), missing };
}

/** One digest for a set of path → sha256 pairs. */
export function digestOf(files: Readonly<Record<string, string>>): string {
  return sha256(Object.keys(files).sort().map(path => path + "\0" + files[path] + "\n").join(""));
}

/** The digest of a platform package's source: every file under its "native.inputs" that git
 *  treats as source (tracked, or new and not ignored), by path and content. Build output under
 *  those paths (target/, node_modules) is ignored. Git may check out the same source with
 *  LF or CRLF, even within one tree. Normalize UTF-8 text here only, never payload bytes. */
export function inputsDigest(p: Platform, root: string = ROOT): string {
  const listed = must(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...nativeConfig(p).inputs], { cwd: root });
  const paths = [...new Set(listed.split("\0").filter(Boolean))].sort();
  if (paths.length === 0) throw new ReleaseError(`${p.name}: no source files under its native inputs (${nativeConfig(p).inputs.join(", ")})`);
  const files: Record<string, string> = {};
  for (const path of paths) {
    const abs = join(root, path);
    if (!existsSync(abs)) continue; // a tracked file deleted in the working tree isn't an input
    const bytes = readFileSync(abs);
    files[path] = sha256(!bytes.includes(0) && isUtf8(bytes) ? bytes.toString("utf8").replaceAll("\r\n", "\n") : bytes);
  }
  return digestOf(files);
}

/** The sha256 of every payload file on disk. */
export function hashPayload(p: Platform): Readonly<Record<string, string>> {
  const dir = packageDir(p);
  const { files, missing } = payloadFiles(p);
  if (missing.length) throw new ReleaseError(`${p.name}: the build didn't produce ${missing.join(", ")}`);
  return Object.fromEntries(files.map(f => [f, sha256(readFileSync(join(dir, f)))]));
}

export function readRecord(p: Platform): BuildRecord | null {
  const path = join(packageDir(p), RECORD);
  if (!existsSync(path)) return null;
  const json = readJsonObject(path);
  const files = json["files"], built = json["built"], tested = json["tested"];
  const inputs = text(json, "inputs");
  const fileMap: Record<string, string> = {};
  if (isJsonObject(files)) for (const [k, v] of Object.entries(files)) if (typeof v === "string") fileMap[k] = v;
  const stamp = (v: JsonObject) => ({ host: text(v, "host") ?? "", at: text(v, "at") ?? "" });
  if (!inputs || !isJsonObject(files) || !isJsonObject(built) || !(tested === null || isJsonObject(tested)))
    throw new ReleaseError(`${relative(ROOT, path)} isn't a build record. Rebuild with \`bun run build:native ${p.name}\`.`);
  return {
    inputs, files: fileMap, built: stamp(built),
    tested: tested === null ? null : { files: text(tested, "files") ?? "", ...stamp(tested) },
  };
}

function writeRecord(p: Platform, record: BuildRecord): void {
  writeFileSync(join(packageDir(p), RECORD), JSON.stringify(record, null, 2) + "\n");
}

/** Where a platform package's payload stands against the source in this working tree. */
export function nativeState(p: Platform, root: string = ROOT): NativeState {
  const record = readRecord(p);
  if (!record) return { kind: "unbuilt" };
  const dir = packageDir(p);
  const { files, missing } = payloadFiles(p);
  const changed = [...missing, ...Object.keys(record.files).filter(f => !files.includes(f)),
    ...files.filter(f => record.files[f] !== sha256(readFileSync(join(dir, f))))];
  if (changed.length) return { kind: "modified", record, files: [...new Set(changed)].sort() };
  if (inputsDigest(p, root) !== record.inputs) return { kind: "stale", record };
  if (!record.tested || record.tested.files !== digestOf(record.files)) return { kind: "untested", record };
  return { kind: "ready", record };
}

/** One line for a state, saying what to do next where something is owed. */
export function describeState(p: Platform, state: NativeState): string {
  const where = hostsOf(p.manifest);
  switch (state.kind) {
    case "ready": {
      const t = state.record.tested;
      return "ready: built on " + state.record.built.host + ", hardware-tested" + (t ? " on " + t.host + " " + t.at.slice(0, 10) : "");
    }
    case "untested": return "untested: built on " + state.record.built.host + "; run `bun run verify:hw " + short(p) + "` on " + where;
    case "stale": return "stale: its source changed since the committed build; run `bun run build:native " + short(p) + "` on " + where;
    case "modified": return "modified: " + state.files.slice(0, 3).join(", ") + (state.files.length > 3 ? ", …" : "") +
      " differ from build.json; run `bun run build:native " + short(p) + "` on " + where;
    case "unbuilt": return "unbuilt: no build.json; run `bun run build:native " + short(p) + "` on " + where;
  }
}

const short = (p: Platform): string => p.name.replace(/^@tongue-core\//, "");

/** Builds a platform package on this host when its source changed since its record (or always,
 *  with force), then records the result. The hardware-test stamp survives a rebuild that
 *  produces identical bytes. Returns whether it built. */
export function buildNative(p: Platform, options: { readonly force: boolean; readonly log: (line: string) => void; readonly root?: string }): boolean {
  const root = options.root ?? ROOT;
  if (!runsOn(p.manifest)) throw new ReleaseError(`${p.name} builds on ${hostsOf(p.manifest)}, not ${HOST}`);
  const scripts = p.manifest["scripts"];
  if (!isJsonObject(scripts) || typeof scripts["build"] !== "string") throw new ReleaseError(`${p.name} has no "build" script`);
  const before = readRecord(p);
  const inputs = inputsDigest(p, root);
  const state = before ? nativeState(p, root) : null;
  if (!options.force && state && (state.kind === "ready" || state.kind === "untested")) {
    checkGpuExports(packageDir(p), p.native?.device);
    options.log(`  up to date  ${p.name}  (${state.kind})`);
    return false;
  }
  options.log(`  building    ${p.name}  (${state ? state.kind : "unbuilt"})`);
  const built = run(["bun", "run", "build"], { cwd: packageDir(p) });
  if (built.code !== 0) throw new ReleaseError(`${p.name}: the build failed:\n${built.out.slice(-4000)}`);
  checkGpuExports(packageDir(p), p.native?.device);
  const files = hashPayload(p);
  const digest = digestOf(files);
  const tested = before?.tested && before.tested.files === digest ? before.tested : null;
  writeRecord(p, { inputs, files, built: { host: HOST, at: new Date().toISOString() }, tested });
  options.log(`  built       ${p.name}  ${Object.keys(files).length} files${tested ? ", same bytes as the tested build" : ""}`);
  return true;
}

/** Records that the payload on disk passed its hardware tests on this host. Only for a payload
 *  that matches its record and its source; a stamp that already covers these bytes is kept as is. */
export function stampTested(p: Platform, root: string = ROOT): void {
  const state = nativeState(p, root);
  if (state.kind !== "ready" && state.kind !== "untested")
    throw new ReleaseError(`${p.name}: ${describeState(p, state)}`);
  const digest = digestOf(state.record.files);
  if (state.record.tested?.files === digest) return;
  writeRecord(p, { ...state.record, tested: { files: digest, host: HOST, at: new Date().toISOString() } });
}
