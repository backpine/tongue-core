import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import type { FilmDoc } from "@tongue-core/project/doc";
import { Effect } from "effect";
import { annotationStore, annotationResponse, listAnnotations, reviewAnnotation } from "../src/studio/annotations.ts";

const scratch = mkdtempSync(join(tmpdir(), "studio-notes-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const doc: FilmDoc = {
  format: "tongue.film", version: 1, film: { width: 1280, height: 720, fps: 30, background: "#000", tail: 0, length: 90 },
  kit: null, kitSchema: null, assets: [], scenes: [], warnings: [],
  tracks: [{ id: "dialogue", kind: "audio", clips: [], transitions: [] }],
};
const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>) => Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));
const note = { text: "Reduce the gain", track: "dialogue", frame: 45 };

test("Studio and the agent share revisions without compiling the project", async () => {
  const project = mkdtempSync(join(scratch, "film-"));
  writeFileSync(join(project, "tongue.json"), "{}");
  const studio = annotationStore(join(project, ".tongue"));
  try {
    studio.change({ type: "create", ...note }, doc);
    studio.change({ type: "create", text: "Opening", frame: 0, track: null }, doc);
    expect((await run(listAnnotations(project))).map(n => n.id)).toEqual([2, 1]);
    expect(await run(reviewAnnotation(project, { type: "read", id: 1 }))).toMatchObject({ ...note, status: "open" });
    expect(() => studio.act({ type: "close", id: 1 })).toThrow("Only addressed");
    expect(() => studio.act({ type: "address", id: 1, response: " " })).toThrow("Describe");
    const before = studio.version();
    await run(reviewAnnotation(project, { type: "address", id: 1, response: "Reduced by 2 dB" }));
    expect(studio.version()).not.toBe(before);
    expect(() => studio.change({ type: "delete", id: 1, revision: 1 }, doc)).toThrow("changed");
    expect(() => studio.change({ type: "edit", id: 1, revision: 1, ...note }, doc)).toThrow("changed");
    const closed = await run(reviewAnnotation(project, { type: "close", id: 1 }));
    expect(closed).toMatchObject({ status: "closed", response: "Reduced by 2 dB", revision: 3 });
    studio.change({ type: "edit", id: 1, revision: closed.revision, ...note, text: "A little more" }, doc);
    expect(studio.act({ type: "read", id: 1 })).toMatchObject({ status: "open", response: null, revision: 4 });
    studio.change({ type: "delete", id: 1, revision: 4 }, doc);
    expect(() => studio.act({ type: "read", id: 1 })).toThrow("does not exist");
  } finally {
    studio.dispose();
  }
});

test("invalid HTTP writes leave the store untouched", async () => {
  const store = annotationStore(join(scratch, "invalid"));
  const origin = "http://127.0.0.1:4420";
  let changes = 0;
  const post = (fields: object, from = origin) => annotationResponse(new Request(origin + "/api/annotations", {
    method: "POST", headers: { origin: from, "content-type": "application/json" },
    body: JSON.stringify({ type: "create", ...note, ...fields }),
  }), store, () => doc, () => changes++);
  try {
    expect((await post({}, "https://example.org")).status).toBe(403);
    for (const invalid of [{ frame: -1 }, { frame: 2.5 }, { text: " " }, { text: "x".repeat(4001) }, { type: "close" }]) {
      expect((await post(invalid)).status).toBe(400);
    }
    expect((await post({ frame: 90 })).status).toBe(409);
    expect((await post({ track: "missing" })).status).toBe(409);
    expect(changes).toBe(0);
    expect(store.list()).toEqual([]);
  } finally {
    store.dispose();
  }
});
