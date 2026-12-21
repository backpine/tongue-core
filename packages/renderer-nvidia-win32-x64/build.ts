// Builds target/bin for @tongue-core/renderer-nvidia-win32-x64 on Windows x64 with MSVC.
// The same NVDEC, CUDA, GLES and NVENC sources as the Linux package, on a WGL context.
// Needs Visual Studio Build Tools 2022 (C++), Rust (MSVC), vcpkg (VCPKG_ROOT) and the NVIDIA driver.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { symbols } from "../renderer/src/gpu/abi.ts";
import { cargoEnv, fetchPinned, importLibrary, msvcEnv, run, stage, vcpkg } from "../../scripts/msvc.ts";

const here = import.meta.dir;
const root = join(here, "../..");
const deps = join(here, "target/.deps");
const obj = join(deps, "obj");
mkdirSync(join(deps, "ffnvcodec"), { recursive: true });
mkdirSync(obj, { recursive: true });

// Video Codec SDK 12.2 headers: NVENC API 12.2 runs on Windows drivers from 551.76, where
// the Linux package's SDK 13 needs 570. The code uses no SDK 13 additions.
const pins = readFileSync(join(here, "headers.sha256"), "utf8");
for (const line of pins.split(/\r?\n/)) {
  const [hash, file] = line.split(/\s+/);
  if (!hash || !file?.startsWith("ffnvcodec/")) continue;
  await fetchPinned(`https://raw.githubusercontent.com/FFmpeg/nv-codec-headers/n12.2.72.0/include/${file}`, join(deps, file), hash);
}

const env = msvcEnv();
const prefix = vcpkg(here, join(deps, "vcpkg"));
run("cargo", ["build", "--locked", "--release", "--lib", "--manifest-path", join(root, "crates/media/Cargo.toml")], { env: cargoEnv() });
run("cargo", ["rustc", "--crate-type", "cdylib", "--manifest-path", join(root, "crates/gpu-raster/Cargo.toml"), "--release", "--lib", "--locked"], { env: cargoEnv() });

// Shaders, as native/gles/embed.py emits them for Linux.
const shaders = join(root, "native/gles/shaders");
writeFileSync(join(deps, "shaders.h"), readdirSync(shaders).sort().map(name =>
  `static const char ${name.replace(".", "_")}[] = ${JSON.stringify(readFileSync(join(shaders, name), "utf8").replace(/\r\n/g, "\n"))};\n`).join(""));

// Export exactly what the worker binds. Rust exports the raster symbols from gpu_raster.dll.
writeFileSync(join(deps, "tongue_nvidia.def"), "LIBRARY tongue_nvidia.dll\nEXPORTS\n" +
  [...symbols.driver, ...symbols.capabilities, ...symbols.software, ...symbols.timer].join("\n") + "\n");
const system = join(process.env["SystemRoot"] ?? "C:\\Windows", "System32");
const drivers = ["nvcuda.dll", "nvcuvid.dll", "nvEncodeAPI64.dll"].map(dll => importLibrary(join(system, dll), deps, env));

const native = join(here, "../renderer-nvidia/native");
const sources = ["device.c", "decode.c", "encode.c", "vp9.c", "wgl.c"].map(f => join(native, f))
  .concat(["convert.c", "timing.c"].map(f => join(root, "native/gles", f)));
const media = join(root, "crates/media/target/release");
const out = join(deps, "tongue_nvidia.dll");
run("cl", ["/nologo", "/std:c17", "/O2", "/MD", "/W3", "/WX", "/wd4244", "/wd4267", "/wd4996", "/D_CRT_SECURE_NO_WARNINGS", "/LD",
  `/Fo${obj}\\`, `/I${deps}`, `/I${join(prefix, "include")}`, `/I${native}`, ...sources, `/Fe${out}`,
  "/link", `/DEF:${join(deps, "tongue_nvidia.def")}`, join(media, "tongue_input.dll.lib"), join(prefix, "lib/vpx.lib"),
  ...drivers, "opengl32.lib", "user32.lib", "gdi32.lib"], { env });

stage(join(here, "target/bin"), [
  [out, "tongue_nvidia.dll"],
  [join(media, "tongue_input.dll"), "tongue_input.dll"],
  [join(root, "crates/gpu-raster/target/release/gpu_raster.dll"), "gpu_raster.dll"],
], "nvidia.sha256");
