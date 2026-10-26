import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// The entry points are boundaries: each bundled on its own must not pull in what it promises not
// to. /timeline has no engine and no React; /player has no React. (Fingerprints: the engine's
// embedded wasm raster and its renderer; React's internals.)

const ENGINE = ["rasterWasmBase64", "FilmRenderer"];
const REACT = ["__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE", "react.transitional.element"];

/** An entry bundled the way an app uses it: everything it exports, kept. Bundled by `bun build` in
 *  its own process (inside a test process, Bun's first Bun.build misses relative re-exports). */
function bundle(entry: string): string {
  const dir = mkdtempSync(join(tmpdir(), "tongue-ui-entry-"));
  try {
    const stub = join(dir, "app.ts"), out = join(dir, "app.js");
    writeFileSync(stub, `import * as entry from ${JSON.stringify(resolve(import.meta.dir, "../src", entry))};\nObject.assign(globalThis, { entry });\n`);
    const r = Bun.spawnSync(["bun", "build", stub, "--target", "browser", "--format", "esm", "--outfile", out], { stdout: "pipe", stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(`bun build failed:\n${new TextDecoder().decode(r.stderr)}`);
    return readFileSync(out, "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("entry points", () => {
  test("/timeline: no engine, no React", () => {
    const code = bundle("timeline/index.ts");
    expect(code).toContain("makeTimeline");
    for (const mark of [...ENGINE, ...REACT]) expect(code.includes(mark)).toBe(false);
  });

  test("/player: no React, and the engine stays in the worker (the page doesn't carry the raster)", () => {
    const code = bundle("player/index.ts");
    expect(code).toContain("createPlayer");
    for (const mark of [...ENGINE, ...REACT]) expect(code.includes(mark)).toBe(false);
  });
});
