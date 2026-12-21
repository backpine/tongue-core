import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";

test("JSON failures identify permanent remote-media errors for agents", async () => {
  const root = await mkdtemp(join(tmpdir(), "tongue-cli-remote-"));
  const server = Bun.serve({ port: 0, fetch: () => new Response("gone", { status: 404 }) });
  try {
    await mkdir(join(root, "scenes"));
    await Bun.write(join(root, "tongue.json"), JSON.stringify({ name: "remote", tongue: "0.1.0" }));
    await Bun.write(join(root, "scenes/title.tsx"), `import { scene, video } from "@tongue-core/film"; const missing = video(${JSON.stringify(`${server.url.href}missing.mp4`)}, { name: "missing" }); export default scene({ name: "title", duration: 30, render: () => <video src={missing} /> });`);
    await Bun.write(join(root, "film.tsx"), 'import { Film, Track, Clip } from "@tongue-core/film"; import title from "./scenes/title.tsx"; export default <Film width={64} height={36} fps={30}><Track id="main"><Clip scene={title} id="title" /></Track></Film>;');
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "../src/bin.ts"), "build", root, "--json"], { stdout: "pipe", stderr: "pipe", env: { ...process.env, TONGUE_MEDIA_CACHE: join(root, "cache") } });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    const json: unknown = JSON.parse(stderr.trim());
    const result = Schema.decodeUnknownSync(Schema.Struct({ ok: Schema.Boolean, error: Schema.Struct({ tag: Schema.String, asset: Schema.String, reason: Schema.String, status: Schema.Number, retryable: Schema.Boolean }) }))(json);
    expect(code).toBe(2); expect(stdout).toBe("");
    expect(result).toMatchObject({ ok: false, error: { tag: "MediaFailure", asset: "video:missing", reason: "http", status: 404, retryable: false } });
  } finally { server.stop(true); await rm(root, { recursive: true, force: true }); }
}, 15_000);
