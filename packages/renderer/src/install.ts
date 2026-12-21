import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Effect, FileSystem, Schema } from "effect";
import { BackendUnavailable, RENDER_PROTOCOL, type RendererProvider } from "@tongue-core/sdk";
import { digest, MEDIA_PROTOCOL } from "./index.ts";
import { backends, packageName } from "./backends/definitions.ts";
import { BACKEND_API, Backend } from "./video/protocol.ts";

const Contract = Schema.Struct({ backend: Backend, api: Schema.Int, output: Schema.optional(Schema.Int), capabilities: Schema.optional(Schema.Int), media: Schema.Int, render: Schema.Int });
export const BackendManifest = Schema.Struct({
  name: Schema.String, version: Schema.String, tongue: Contract,
  os: Schema.Array(Schema.String), cpu: Schema.Array(Schema.String),
});
const Entry = Schema.Struct({
  ...BackendManifest.fields, file: Schema.String, sha256: Schema.String, manifest: Schema.String,
});
export const Catalog = Schema.Struct({ format: Schema.Literal(1), packages: Schema.Array(Entry) });
const Pin = Schema.Struct({ tongueRenderers: Schema.Struct({ sha256: Schema.String }) });
const Host = Schema.Struct({ tongueCatalog: Schema.optional(Schema.Boolean) });
type Info = NonNullable<RendererProvider["backendPackage"]>;

const hash = (data: Uint8Array | string) => new Bun.CryptoHasher("sha256").update(data).digest("hex");
const invalid = (backend: Backend, message: string) => new BackendUnavailable({ backend, message });
const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(BackendManifest));

export function compatible(pkg: typeof BackendManifest.Type, backend: Backend) {
  const { tongue } = pkg;
  const { output, capabilities } = backends[backend];
  return pkg.name === packageName(backend) && tongue.backend === backend &&
    tongue.api === BACKEND_API &&
    tongue.output === output && (tongue.capabilities === undefined || tongue.capabilities === capabilities) &&
    tongue.media === MEDIA_PROTOCOL && tongue.render === RENDER_PROTOCOL &&
    pkg.os.includes(process.platform) && pkg.cpu.includes(process.arch) &&
    /^\d+\.\d+\.\d+/.test(pkg.version) && Bun.semver.satisfies(pkg.version, pkg.version);
}

export function selectPackage(catalog: typeof Catalog.Type, backend: Backend) {
  return catalog.packages.filter(p => compatible(p, backend))
    .sort((a, b) => Bun.semver.order(b.version, a.version))[0];
}

const verify = Effect.fn("Backend.verify")(function* (backend: Backend, bin: string, pin?: string) {
  const fs = yield* FileSystem.FileSystem;
  if (pin !== undefined) {
    // The native loader also searches this directory for transitive dependencies.
    const allowed = [...backends[backend].libraries, backend + ".sha256"];
    const entries = yield* fs.readDirectory(bin);
    if (entries.length !== allowed.length || !entries.every(name => allowed.includes(name)))
      return yield* invalid(backend, "Unexpected backend directory contents");
  }
  const manifest = yield* fs.readFileString(join(bin, backend + ".sha256"));
  if (pin !== undefined && pin !== hash(manifest)) return yield* invalid(backend, "Invalid backend manifest digest");
  for (const file of backends[backend].libraries) {
    const sha = yield* digest(join(bin, file));
    if (!manifest.split(/\r?\n/).includes(sha + "  " + file)) return yield* invalid(backend, "Checksum mismatch for " + file);
  }
  return hash(manifest);
});

const localPackage = Effect.fn("Backend.localPackage")(function* (backend: Backend, source: "workspace" | "package") {
  const fs = yield* FileSystem.FileSystem;
  const path = source === "workspace"
    ? join(import.meta.dir, "../..", packageName(backend).replace("@tongue-core/", ""), "package.json")
    : yield* Effect.try({
      try: () => Bun.resolveSync(packageName(backend) + "/package.json", import.meta.dir),
      catch: () => invalid(backend, "Missing " + packageName(backend) + " dependency. Reinstall @tongue-core/renderer."),
    });
  const pkg = yield* decodeManifest(yield* fs.readFileString(path));
  if (!compatible(pkg, backend)) return yield* invalid(backend, "Incompatible backend package " + path);
  const bin = join(dirname(path), "target/bin");
  const sha256 = yield* verify(backend, bin);
  const info: Info = { name: pkg.name, version: pkg.version, api: BACKEND_API, sha256, directory: bin, source };
  return { bin, info, capabilities: pkg.tongue.capabilities };
});

const extract = Effect.fn("Backend.extract")(function* (pkg: typeof Entry.Type, root: string, bin: string) {
  const fs = yield* FileSystem.FileSystem;
  const backend = pkg.tongue.backend;
  const parent = dirname(bin);
  const check = verify(backend, bin, pkg.manifest);
  const bytes = yield* fs.readFile(join(root, "tarballs", pkg.file));
  if (hash(bytes) !== pkg.sha256) return yield* invalid(backend, "Archive checksum mismatch for " + pkg.name);
  const files = yield* Effect.tryPromise(() => new Bun.Archive(bytes).files());
  const json = files.get("package/package.json");
  if (!json) return yield* invalid(backend, "Missing backend package.json");
  const meta = yield* decodeManifest(yield* Effect.tryPromise(() => json.text()));
  if (!compatible(meta, backend) || meta.tongue.output !== pkg.tongue.output ||
      meta.tongue.capabilities !== pkg.tongue.capabilities || meta.version !== pkg.version)
    return yield* invalid(backend, "Incompatible archive for " + pkg.name + "@" + pkg.version);
  yield* fs.makeDirectory(parent, { recursive: true, mode: 0o700 });
  const tmp = yield* fs.makeTempDirectoryScoped({ directory: parent, prefix: ".install-" });
  const stage = join(tmp, "bin");
  yield* fs.makeDirectory(stage);
  // Extract only these names, never archive paths, links or package scripts.
  for (const file of [...backends[backend].libraries, backend + ".sha256"]) {
    const entry = files.get("package/target/bin/" + file);
    if (!entry) return yield* invalid(backend, "Missing " + file);
    yield* fs.writeFile(join(stage, file), yield* Effect.tryPromise(() => entry.bytes()));
    if (backend === "apple" && (file === "inspect" || file === "audio")) yield* fs.chmod(join(stage, file), 0o755);
  }
  yield* verify(backend, stage, pkg.manifest);
  if ((yield* fs.exists(bin)) && !(yield* Effect.isSuccess(check)))
    yield* fs.rename(bin, join(tmp, "invalid")).pipe(Effect.ignore);
  // Another process may have completed the same install first.
  yield* fs.rename(stage, bin).pipe(Effect.catch(error => check.pipe(Effect.mapError(() => error))));
  yield* check;
}, Effect.scoped);

// A project opened by the CLI must never get to choose executable code. Resolve
// the pin beside the installed CLI, or accept an explicitly supplied path + pin.
export const installBackend = Effect.fn("Backend.install")(function* (backend: Backend, env: Readonly<Record<string, string | undefined>> = process.env) {
  const fs = yield* FileSystem.FileSystem;
  const explicit = env["TONGUE_RENDERER_CATALOG"];
  const override = env["TONGUE_RENDERER_SHA256"];
  if (explicit === undefined && override === undefined) {
    if (import.meta.file.endsWith(".ts")) return yield* localPackage(backend, "workspace");
    const host = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Host))(
      yield* fs.readFileString(join(import.meta.dir, "../package.json")));
    if (!host.tongueCatalog) return yield* localPackage(backend, "package");
  }
  if ((explicit !== undefined || override !== undefined) && (!explicit || !override)) return yield* invalid(backend, "Set both TONGUE_RENDERER_CATALOG and TONGUE_RENDERER_SHA256");
  const path = explicit ? resolve(explicit) : join(import.meta.dir, "../../../../renderers.json");
  const root = dirname(path);
  const pin = override ?? (yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Pin))(
    yield* fs.readFileString(join(root, "package.json")))).tongueRenderers.sha256;
  const source = yield* fs.readFileString(path);
  if (hash(source) !== pin) return yield* invalid(backend, "Renderer catalog checksum mismatch");
  const catalog = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Catalog))(source);
  const pkg = selectPackage(catalog, backend);
  if (!pkg) return yield* invalid(backend, "No compatible " + backend + " package for " + process.platform + "/" + process.arch +
    " (API " + BACKEND_API + ", media " + MEDIA_PROTOCOL + ", render " + RENDER_PROTOCOL + ")");
  if (!/^[a-zA-Z0-9.+-]+$/.test(pkg.version) || !/^[a-zA-Z0-9_.-]+\.tgz$/.test(pkg.file) || !/^[a-f0-9]{64}$/.test(pkg.sha256))
    return yield* invalid(backend, "Invalid backend artifact descriptor");

  const home = env["TONGUE_RENDERER_HOME"] ?? join(env["XDG_CACHE_HOME"] ?? join(homedir(), ".cache"), "tongue/renderers");
  const parent = resolve(home, backend);
  const bin = join(parent, pkg.version + "-" + pkg.sha256);
  const check = verify(backend, bin, pkg.manifest);
  const cached = yield* Effect.isSuccess(check);
  if (!cached) yield* extract(pkg, root, bin);
  const info: Info = {
    name: pkg.name, version: pkg.version, api: BACKEND_API, sha256: pkg.sha256,
    directory: bin, source: cached ? "cache" : "installed",
  };
  return { bin, info, capabilities: pkg.tongue.capabilities };
});
