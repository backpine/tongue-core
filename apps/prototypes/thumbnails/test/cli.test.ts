import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadImage } from "@napi-rs/canvas";
import { decodeSceneFile } from "../src/scene.ts";

const cli = join(import.meta.dir, "../src/cli.ts");
const temporary: string[] = [];

async function run(args: string[], input?: string) {
  const child = Bun.spawn([process.execPath, cli, ...args], {
    stdin: input === undefined ? "ignore" : new Blob([input]), stdout: "pipe", stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { stdout, stderr, code };
}

async function ok(args: string[], input?: string) {
  const result = await run(args, input);
  if (result.code !== 0) throw new Error(result.stderr);
  return result.stdout;
}

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "thumb-test-"));
  temporary.push(directory);
  const path = join(directory, "scene.json");
  await ok(["init", path, "--blank"]);
  await ok(["layer", "add", "text", path, "title", "--text", "Main title"]);
  await ok(["layer", "add", "rect", path, "block", "--width", "100", "--height", "100", "--fill", "#880055"]);
  return { path, directory };
}

afterEach(async () => {
  for (const directory of temporary.splice(0)) await rm(directory, { recursive: true, force: true });
});

test("layer commands edit stable IDs and preview without changing the scene", async () => {
  const { path, directory } = await fixture();
  await ok(["layer", "add", "image", path, "photo", "--src", join(import.meta.dir, "../examples/assets/alpine.webp")]);
  await ok(["layer", "order", path, "photo", "--back"]);
  await ok(["layer", "move", path, "title", "--by", "8,-5"]);
  await ok(["layer", "set", path, "title", "block", "--opacity", "0.7"]);
  expect(await ok(["layer", "show", path, "title", "--json"])).toContain('"x":8');
  expect(await ok(["layer", "list", path])).toContain("Front → back");
  const file = Bun.file(path);
  const before = await file.text();
  const output = join(directory, "preview.webp");
  const response = await ok(["view", path, "--out", output, "--only", "title", "--hide", "block", "--scale", "0.25", "--json"]);
  expect(response).toContain('"layers":["title"]');
  const image = await loadImage(await Bun.file(output).bytes());
  expect([image.width, image.height]).toEqual([320, 180]);
  expect(await file.text()).toBe(before);
  await ok(["layer", "remove", path, "block"]);
  expect(decodeSceneFile(await file.text()).layers.map((layer) => layer.id)).toEqual(["photo", "title"]);
}, 20_000);

test("a failed batch rolls back every edit, and dry-run leaves the document intact", async () => {
  const { path } = await fixture();
  const file = Bun.file(path);
  const before = await file.text();
  const batch = JSON.stringify([
    { op: "setText", id: "title", changes: { size: 120 } },
    { op: "setText", id: "block", changes: { size: 120 } },
  ]);
  const result = await run(["layer", "apply", path, "--file", "-", "--json"], batch);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("Edit 2 (setText): block is rect, expected text");
  expect(await file.text()).toBe(before);
  const preview = await ok(["layer", "set", path, "title", "--size", "120", "--dry-run", "--json"]);
  expect(preview).toContain('"size":120');
  expect(await file.text()).toBe(before);
}, 20_000);
