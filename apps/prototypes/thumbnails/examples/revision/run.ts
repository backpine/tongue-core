import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { recipes } from "./recipes.ts";
import type { Recipe } from "./recipes.ts";

export const out = join(import.meta.dir, "../../out/revision");
const cli = join(import.meta.dir, "../../src/cli.ts");
const stage = process.argv[2];
if (stage !== "draft" && stage !== "final") throw new Error("Pass draft or final");

async function thumb(args: string[], input?: string) {
  const proc = Bun.spawn([process.execPath, cli, ...args], { stdin: input === undefined ? "ignore" : new Blob([input]), stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`${args.join(" ")}\n${stderr}`);
  return stdout;
}

for (const folder of ["scenes", "draft", "type", "subject", "final", "proof"]) {
  await mkdir(join(out, folder), { recursive: true });
}

async function produce(entry: Recipe) {
  const scene = join(out, "scenes", `${entry.id}.json`);
  const path = (kind: string) => join(out, kind, `${entry.id}.webp`);
  const view = (kind: string, ...flags: string[]) => thumb(["view", scene, "--scale", "0.25", "--out", path(kind), ...flags]);
  if (stage === "draft") {
    await rm(scene, { force: true });
    await thumb(["init", scene, "--blank", "--width", String(entry.width), "--height", String(entry.height), "--background", entry.background]);
    await thumb(["layer", "apply", scene, "--file", "-"], JSON.stringify(entry.draft));
    await Promise.all([
      view("draft"), view("type", "--only", "title"), view("subject", "--only", entry.subject),
      thumb(["layer", "list", scene, "--json"]).then((text) => Bun.write(join(out, "proof", `${entry.id}.draft.json`), text)),
    ]);
  } else {
    // Rebuild from the recipe each time so final is reproducible after further touch-up edits.
    const draft = await Bun.file(join(out, "proof", `${entry.id}.scene.json`)).text();
    await Bun.write(scene, draft);
    const proof = await thumb(["layer", "apply", scene, "--file", "-", "--json"], JSON.stringify(entry.refine));
    await Bun.write(join(out, "proof", `${entry.id}.edits.json`), proof);
    await Promise.all([thumb(["render", scene, "--out", path("final")]), thumb(["check", scene])]);
  }
  console.log(`${stage} · ${entry.id}`);
  if (stage === "draft") await Bun.write(join(out, "proof", `${entry.id}.scene.json`), Bun.file(scene));
}

for (let i = 0; i < recipes.length; i += 5) {
  await Promise.all(recipes.slice(i, i + 5).map(produce));
}
