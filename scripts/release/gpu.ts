// Inspect the actual exports without opening the driver or requiring a GPU on the build host.
import { join } from "node:path";
import { backends, rasterLibrary } from "../../packages/renderer/src/backends/definitions.ts";
import { symbols } from "../../packages/renderer/src/gpu/abi.ts";
import { appleEncoderSymbol } from "../../packages/renderer/src/apple/abi.ts";
import { msvcTool } from "../msvc.ts";
import { must } from "./shell.ts";
import { type Native, ReleaseError } from "./workspace.ts";

export function missingExports(required: readonly string[], output: string, apple: boolean) {
  const names = new Set(output.split("\n").map(line => {
    const name = line.trim().split(/\s+/).pop() ?? "";
    return apple ? name.replace(/^_/, "") : name;
  }));
  return required.filter(name => !names.has(name));
}

export function checkGpuExports(dir: string, backend: Native["device"]) {
  if (!backend) return;
  const definition = backends[backend];
  const apple = backend === "apple";
  const check = (file: string, required: string[]) => {
    const flags = apple ? ["-gUj"] : ["-D", "-g", "--defined-only"];
    // Windows: dumpbin's export table ends each row with the name, like nm.
    const output = process.platform === "win32"
      ? must([...msvcTool("dumpbin"), "/nologo", "/exports", file], { cwd: join(dir, "target/bin") })
      : must(["nm", ...flags, file], { cwd: join(dir, "target/bin") });
    const missing = missingExports(required, output, apple);
    if (missing.length) throw new ReleaseError(file + " is missing " + missing.join(", "));
  };
  const required = [...symbols.driver];
  if (definition.capabilities) required.push(...symbols.capabilities);
  if (definition.softwareVp9) required.push(...symbols.software);
  if (definition.timers) required.push(...symbols.timer);
  if (apple) required.push(...symbols.raster, appleEncoderSymbol);
  else check(rasterLibrary(backend), symbols.raster);
  check(definition.libraries[0], required);
}
