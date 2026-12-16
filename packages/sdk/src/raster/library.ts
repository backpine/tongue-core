import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

// Finding the native rasterizers: an explicit path from the environment, else the prebuilt
// library in @tongue-core/raster-linux-x64 (an optional dependency, absent on other platforms), plus
// the checks that say whether this machine can run them.

export type RasterLibraryKind = "native" | "gpu";

const ENV: Readonly<Record<RasterLibraryKind, string>> = { native: "TONGUE_NATIVE_RASTER", gpu: "TONGUE_GPU_RASTER" };
const EXPORT: Readonly<Record<RasterLibraryKind, string>> = { native: "nativeRaster", gpu: "gpuRaster" };

const isRecord = (v: unknown): v is object => (typeof v === "object" && v !== null) || typeof v === "function";

/** The platform package's library path, or null when the package isn't installed here. */
function platformLibrary(kind: RasterLibraryKind): string | null {
  if (process.platform === "darwin" && process.arch === "arm64" && kind === "native" && import.meta.file.endsWith(".ts")) {
    const path = new URL("../../../../crates/raster/target/release/libraster.dylib", import.meta.url);
    return existsSync(path) ? Bun.fileURLToPath(path) : null;
  }
  if (process.platform !== "linux" || process.arch !== "x64") return null;
  let mod: unknown;
  try {
    mod = createRequire(import.meta.url)("@tongue-core/raster-linux-x64");
  } catch {
    return null;
  }
  const lookup = isRecord(mod) ? Reflect.get(mod, EXPORT[kind]) : undefined;
  if (typeof lookup !== "function") return null;
  const found: unknown = Reflect.apply(lookup, mod, []);
  const path = isRecord(found) ? Reflect.get(found, "path") : undefined;
  const exists = isRecord(found) ? Reflect.get(found, "exists") : undefined;
  return typeof path === "string" && exists === true ? path : null;
}

/** Where the library is: $TONGUE_NATIVE_RASTER / $TONGUE_GPU_RASTER, else the platform package. */
export const rasterLibraryPath = (kind: RasterLibraryKind): string | null => process.env[ENV[kind]] || platformLibrary(kind);

export const rasterLibraryHint = (kind: RasterLibraryKind): string =>
  `build it with \`bun scripts/build-rasters.ts\` (repo root), install @tongue-core/raster-linux-x64, or set ${ENV[kind]}`;

/** The native library is built for x86-64-v3; loading it on an older CPU would be an illegal
 *  instruction, not an error, so the CPU is checked first (Linux reports its flags). */
export function cpuRunsNativeBuild(): boolean {
  if (process.arch !== "x64" || process.platform !== "linux") return true;
  try {
    const flags = /^flags\s*:(.*)$/m.exec(readFileSync("/proc/cpuinfo", "utf8"))?.[1] ?? "";
    return ["avx2", "bmi2", "fma", "movbe"].every((f) => flags.includes(` ${f}`));
  } catch {
    return false;
  }
}

/** A DRM render node to draw on (what a container gets from `--device /dev/dri`). */
export function hasRenderNode(): boolean {
  try {
    return readdirSync("/dev/dri").some((f) => f.startsWith("renderD"));
  } catch {
    return false;
  }
}
