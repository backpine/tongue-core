import { checkApple } from "./apple.ts";
import { checkInstall } from "./consumer.ts";
import { packAll } from "./pack.ts";
import { buildInputs, type Published, type select } from "./selection.ts";
import { attached, must } from "./shell.ts";
import { stageAll } from "./stage.ts";
import { ReleaseError, ROOT, type Workspace } from "./workspace.ts";

export async function prepare(all: readonly Workspace[], selection: ReturnType<typeof select>, published: Published) {
  const { selected, available } = selection;
  const names = new Set(selected.map(w => w.short));
  const build = (...args: string[]) => console.log(must(args, { cwd: ROOT }));
  if (names.has("renderer-apple")) {
    try {
      checkApple();
    } catch {
      build("bun", "run", "build:apple");
      checkApple();
    }
  }
  if (names.has("raster-linux-x64")) build("bun", "run", "build:rasters", "--no-wasm");
  if (names.has("renderer-amd")) build("bash", "packages/renderer/build-amd.sh");
  if (names.has("renderer-cpu")) build("bash", "packages/renderer/build-cpu.sh");
  if (names.has("media-linux-x64") && !names.has("renderer-amd") && !names.has("renderer-cpu"))
    build("bash", "packages/renderer/build.sh");

  const env: Record<string, string> = {};
  if (names.has("renderer-apple")) env["TONGUE_TEST_APPLE"] = "1";
  if (names.has("renderer-amd")) env["TONGUE_TEST_AMD"] = "1";
  if (await attached(["bun", "run", "verify"], { cwd: ROOT, env }) !== 0)
    throw new ReleaseError("Verification failed. Nothing was published.");
  const staged = stageAll(buildInputs(all, selected), console.log).filter(s => names.has(s.workspace.short));
  const packed = packAll(staged, console.log, undefined, selected, available);
  checkInstall(packed, published);
  return packed;
}
