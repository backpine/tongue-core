import catalog from "./catalog.mjs";
import { generate } from "./generate.mjs";
import base from "../phase6/cases.mjs";
import { cpSync, readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join, basename } from "node:path";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
process.chdir(import.meta.dir + "/..");
const [batch, subset, ...names] = process.argv.slice(2);
assert(/^[a-z0-9_-]+$/.test(batch));
const env = { ...process.env, TONGUE_MEDIA_CACHE: process.cwd() + "/.lab/" + batch + "/cache" };
const dest = "out/p78/" + batch;
mkdirSync(dest, { recursive: true });
const keys = subset === "base" ? base : catalog;
if (subset === "base" && !names.length)
  assert(!existsSync(env.TONGUE_MEDIA_CACHE), "Start a new batch for a cold run");
const server = Bun.spawn(["bun", "phase78/server.mjs"], { stdout: "pipe", stderr: "inherit" });
try {
  const ready = await server.stdout.getReader().read();
  assert(!ready.done);
  for (const s of keys) {
    if (names.length && !names.includes(s.key)) continue;
    const project = ".lab/" + batch + "/films/" + s.key;
    if (subset !== "base") generate(s, project);
    if (!existsSync(project)) {
      const src = subset === "base" ? "films/" + s.film : "phase78/generated/" + s.key;
      cpSync(src, project, { recursive: true, filter: (path) => basename(path) !== ".tongue" });
      for (const path of readdirSync(project, { recursive: true })) {
        if (!/\.tsx?$/.test(path)) continue;
        const file = join(project, path);
        const source = readFileSync(file, "utf8");
        const text = source.replace(
          /"https:\/\/media\.tongue\.dev\/[^"]+"(?=[^}]{0,340}?sha256:\s*"([0-9a-f]{64})")/g,
          (_, sha) => '"http://127.0.0.1:19078/' + sha + '"',
        );
        if (text.includes("https://media.tongue.dev")) throw Error("unmirrored asset " + file);
        if (text !== source) writeFileSync(file, text);
      }
    }
    const out = process.cwd() + "/" + dest + "/" + s.key;
    const t = performance.now();
    const args = [
      "cli/src/bin.ts",
      "render",
      project + "/film.tsx",
      "--resident",
      "--workers",
      String(s.workers ?? 1),
      "--encoder",
      "vaapi-" + (s.codec || "h264"),
      "--qp",
      String(s.qp ?? 12),
      "--out",
      out + ".mp4",
      "--json",
    ];
    const result = spawnSync("bun", args, { env, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
    if (result.status !== 0) {
      writeFileSync(out + ".error", result.stdout + "\n" + result.stderr);
      console.error(s.key, result.status, (result.stdout || result.stderr).slice(-500));
      process.exitCode = 1;
      break;
    }
    const { out: discard, ...data } = JSON.parse(result.stdout);
    data.elapsed = (performance.now() - t) / 1000;
    assert(data.ok && data.frames === s.frames && data.profile.surfaces.outputs === s.frames);
    data.sha256 = createHash("sha256")
      .update(readFileSync(out + ".mp4"))
      .digest("hex");
    writeFileSync(out + ".json", JSON.stringify(data, null, 2) + "\n");
    console.log(s.key, data.frames, data.seconds.toFixed(2), data.elapsed.toFixed(2), data.sha256.slice(0, 10));
  }
} finally {
  server.kill();
  await server.exited;
}
