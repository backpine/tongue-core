// Build once on Apple silicon and verify the same native inputs when staging on Linux.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, ReleaseError } from "./workspace.ts";

const root = join(ROOT, "packages/renderer-apple/target");
const hash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputs = ["packages/renderer/build-apple.sh", "packages/renderer/native/input.h",
  ...["packages/renderer-apple/native/*", "crates/*/src/**/*.rs", "crates/*/Cargo.toml", "crates/*/Cargo.lock"]
    .flatMap(pattern => [...new Bun.Glob(pattern).scanSync({ cwd: ROOT, onlyFiles: true })])].sort();

export function checkApple(write = false) {
  const files = ["libtongue_apple.dylib", "libtongue_input.dylib", "inspect", "audio"];
  const manifest = files.map(file => hash(join(root, "bin", file)) + "  " + file + "\n").join("");
  if (readFileSync(join(root, "bin/apple.sha256"), "utf8") !== manifest)
    throw new ReleaseError("Apple binary checksum mismatch");
  const digest = createHash("sha256").update(manifest);
  for (const name of inputs) digest.update(name + "\0" + hash(join(ROOT, name)));
  const pin = join(root, "build.sha256");
  const actual = digest.digest("hex") + "\n";
  if (write) writeFileSync(pin, actual);
  else if (actual !== readFileSync(pin, "utf8"))
    throw new ReleaseError("Apple native sources or libraries changed. Rebuild and qualify on macOS.");
}

if (import.meta.main) checkApple(process.argv[2] === "build" && process.platform === "darwin" && process.arch === "arm64");
